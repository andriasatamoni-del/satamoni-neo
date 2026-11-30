import request from "supertest";
import { and, eq } from "drizzle-orm";
import { accounts, journalEntries, journalEntryLines } from "../../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { employees, payrollAdjustments } from "../../../src/contexts/hr-payroll/infrastructure/persistence/hr-payroll.tables";
import { purchases } from "../../../src/contexts/purchases/infrastructure/persistence/purchases.tables";
import { auth, bootstrap, count, createOrder, fireConcurrently, ledgerImbalance, teardown, VARIANT_PRICE, type World } from "../phase31/harness";

jest.setTimeout(60000);

describe("Shifts: close, variance journal and accountant reconciliation (strict accounting)", () => {
  let world: World;

  beforeAll(async () => {
    world = await bootstrap("shiftflow");
  });

  afterAll(async () => {
    await teardown(world);
  });

  async function openShift(token: string, openingCash: number, branchId = world.branchA): Promise<string> {
    const res = await request(world.http()).post("/shifts/open").set(auth(token)).send({ branchId, openingCash });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }

  async function closeShift(token: string, shiftId: string, actualCash: number) {
    const res = await request(world.http()).post(`/shifts/${shiftId}/close`).set(auth(token)).send({ actualCash });
    expect(res.status).toBe(201);
    return res.body;
  }

  async function sellOrders(token: string, methods: string[], branchId = world.branchA) {
    for (const paymentMethodId of methods) {
      const res = await createOrder(world, token, { paymentMethodId, branchId });
      expect(res.status).toBe(201);
    }
  }

  async function shiftJournalLines(shiftId: string) {
    return world.db
      .select({ code: accounts.code, debit: journalEntryLines.debit, credit: journalEntryLines.credit })
      .from(journalEntryLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journal_entry_id))
      .innerJoin(accounts, eq(accounts.id, journalEntryLines.account_id))
      .where(and(eq(journalEntries.source_type, "shift_variance"), eq(journalEntries.source_id, shiftId)))
      .then((rows) => rows.map((row) => ({ code: row.code, debit: Number(row.debit), credit: Number(row.credit) })).sort((a, b) => a.code.localeCompare(b.code)));
  }

  async function linkEmployee(userKey: keyof World["tokens"]): Promise<string> {
    const [employee] = await world.db
      .insert(employees)
      .values({ name: `موظف-${userKey}-${world.tag}`, user_id: world.userIds[userKey] })
      .returning({ id: employees.id });
    return employee.id;
  }

  test("a cash shortage is posted balanced, locked to the accountant and charged to the cashier exactly once", async () => {
    const http = world.http();
    const shiftId = await openShift(world.tokens.cashierA, 100);
    await sellOrders(world.tokens.cashierA, [world.cashMethodId, world.cashMethodId, world.visaMethodId]);

    const closed = await closeShift(world.tokens.cashierA, shiftId, 270);
    expect(closed.status).toBe("PENDING_REVIEW");
    expect(closed.expectedCash).toBe(100 + 2 * VARIANT_PRICE);
    expect(closed.cashVariance).toBe(-30);
    expect(closed.cashSales).toBe(2 * VARIANT_PRICE);
    expect(closed.cardSales).toBe(VARIANT_PRICE);
    expect(await shiftJournalLines(shiftId)).toEqual([]);

    const cashierReview = await request(http).post(`/shifts/${shiftId}/review`).set(auth(world.tokens.cashierA)).send({ decision: "approve" });
    expect(cashierReview.status).toBe(403);

    const earlyReconcile = await request(http).post(`/shifts/${shiftId}/reconcile`).set(auth(world.tokens.accountant)).send({ shortageAmount: 30, shortageResolution: "PURCHASE", purchaseDescription: "x" });
    expect(earlyReconcile.status).toBe(409);

    const reviewed = await request(http).post(`/shifts/${shiftId}/review`).set(auth(world.tokens.managerA)).send({ decision: "approve" });
    expect(reviewed.status).toBe(201);
    expect(reviewed.body.status).toBe("CLOSED");

    expect(await shiftJournalLines(shiftId)).toEqual([
      { code: "1100", debit: 0, credit: 30 },
      { code: "6950", debit: 30, credit: 0 },
    ]);
    expect(await ledgerImbalance(world)).toBe(0);

    for (const token of [world.tokens.cashierA, world.tokens.managerA]) {
      const denied = await request(http).post(`/shifts/${shiftId}/reconcile`).set(auth(token)).send({ shortageAmount: 0 });
      expect(denied.status).toBe(403);
    }
    expect((await request(http).get(`/shifts/${shiftId}/reconciliation`).set(auth(world.tokens.cashierA))).status).toBe(403);
    expect((await request(http).get(`/shifts/${shiftId}/reconciliation`).set(auth(world.tokens.managerB))).status).toBe(404);
    expect((await request(http).get(`/shifts/${shiftId}/reconciliation`).set(auth(world.tokens.managerA))).status).toBe(200);

    const view = await request(http).get(`/shifts/${shiftId}/reconciliation`).set(auth(world.tokens.accountant));
    expect(view.status).toBe(200);
    expect(view.body.suggestedShortage).toBe(30);
    expect(view.body.grandTotal).toBe(3 * VARIANT_PRICE);
    expect(view.body.methodTotals).toEqual([
      expect.objectContaining({ paymentMethodId: world.cashMethodId, orderCount: 2, total: 2 * VARIANT_PRICE }),
      expect.objectContaining({ paymentMethodId: world.visaMethodId, orderCount: 1, total: VARIANT_PRICE }),
    ]);

    const negative = await request(http).post(`/shifts/${shiftId}/reconcile`).set(auth(world.tokens.accountant)).send({ shortageAmount: -5 });
    expect(negative.status).toBe(400);

    const employeeId = await linkEmployee("cashierA");
    const attempts = await fireConcurrently(3, () =>
      request(http)
        .post(`/shifts/${shiftId}/reconcile`)
        .set(auth(world.tokens.accountant))
        .send({ shortageAmount: 30, shortageResolution: "CASHIER_ADVANCE", notes: "عجز درج" })
    );
    expect(attempts.map((res) => res.status).sort()).toEqual([201, 409, 409]);
    const winner = attempts.find((res) => res.status === 201)!;
    expect(winner.body.reconciliationStatus).toBe("RECONCILED");
    expect(winner.body.shortageAmount).toBe(30);

    const adjustments = await world.db.select().from(payrollAdjustments).where(eq(payrollAdjustments.employee_id, employeeId));
    expect(adjustments).toHaveLength(1);
    expect(adjustments[0].id).toBe(winner.body.shortageAdjustmentId);
    expect(adjustments[0].adjustment_type).toBe("advance");
    expect(Number(adjustments[0].amount)).toBe(30);

    expect(await count(world, journalEntries, and(eq(journalEntries.source_type, "shift_variance"), eq(journalEntries.source_id, shiftId)))).toBe(1);
    expect(await ledgerImbalance(world)).toBe(0);

    const afterwards = await request(http).post(`/shifts/${shiftId}/reconcile`).set(auth(world.tokens.accountant)).send({ shortageAmount: 0 });
    expect(afterwards.status).toBe(409);
  });

  test("a small cash surplus closes straight away, posts the reverse journal and reconciles with no shortage", async () => {
    const http = world.http();
    const shiftId = await openShift(world.tokens.cashierB, 50, world.branchB);
    await sellOrders(world.tokens.cashierB, [world.cashMethodId], world.branchB);

    const closed = await closeShift(world.tokens.cashierB, shiftId, 50 + VARIANT_PRICE + 15);
    expect(closed.status).toBe("CLOSED");
    expect(closed.cashVariance).toBe(15);
    expect(await shiftJournalLines(shiftId)).toEqual([
      { code: "1100", debit: 15, credit: 0 },
      { code: "6950", debit: 0, credit: 15 },
    ]);

    const view = await request(http).get(`/shifts/${shiftId}/reconciliation`).set(auth(world.tokens.accountant));
    expect(view.body.suggestedShortage).toBe(0);

    const purchasesBefore = await count(world, purchases);
    const adjustmentsBefore = await count(world, payrollAdjustments);
    const reconciled = await request(http)
      .post(`/shifts/${shiftId}/reconcile`)
      .set(auth(world.tokens.accountant))
      .send({ shortageAmount: 0, shortageResolution: "CASHIER_ADVANCE" });
    expect(reconciled.status).toBe(201);
    expect(reconciled.body.shortageAmount).toBe(0);
    expect(reconciled.body.shortageResolution).toBeNull();
    expect(reconciled.body.shortageAdjustmentId).toBeNull();
    expect(reconciled.body.shortagePurchaseId).toBeNull();
    expect(await count(world, purchases)).toBe(purchasesBefore);
    expect(await count(world, payrollAdjustments)).toBe(adjustmentsBefore);
    expect(await ledgerImbalance(world)).toBe(0);
  });

  test("an exact drawer posts no journal", async () => {
    const shiftId = await openShift(world.tokens.cashierA, 100);
    await sellOrders(world.tokens.cashierA, [world.cashMethodId]);
    const closed = await closeShift(world.tokens.cashierA, shiftId, 100 + VARIANT_PRICE);
    expect(closed.status).toBe("CLOSED");
    expect(closed.cashVariance).toBe(0);
    expect(await shiftJournalLines(shiftId)).toEqual([]);
  });

  test("piastre amounts keep an exact variance and a matching journal", async () => {
    const shiftId = await openShift(world.tokens.cashierA, 100.1);
    await sellOrders(world.tokens.cashierA, [world.cashMethodId]);

    const closed = await closeShift(world.tokens.cashierA, shiftId, 200);
    expect(closed.expectedCash).toBe(200.1);
    expect(closed.cashVariance).toBe(-0.1);

    const view = await request(world.http()).get(`/shifts/${shiftId}/reconciliation`).set(auth(world.tokens.accountant));
    expect(view.body.shift.cashVariance).toBe(-0.1);
    expect(view.body.suggestedShortage).toBe(0.1);
    expect(await shiftJournalLines(shiftId)).toEqual([
      { code: "1100", debit: 0, credit: 0.1 },
      { code: "6950", debit: 0.1, credit: 0 },
    ]);
    expect(await ledgerImbalance(world)).toBe(0);
  });
});
