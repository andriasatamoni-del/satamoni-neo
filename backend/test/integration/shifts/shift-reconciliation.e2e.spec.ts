import "reflect-metadata";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { AppModule } from "../../../src/app.module";
import { DATABASE } from "../../../src/shared/database/database.module";
import type { Database } from "../../../src/shared/database/database.token";
import { branches } from "../../../src/contexts/branches/infrastructure/persistence/branches.tables";
import { users } from "../../../src/contexts/identity-access/infrastructure/persistence/identity-access.tables";
import { cashierShifts } from "../../../src/contexts/shifts/infrastructure/persistence/shifts.tables";
import { orders } from "../../../src/contexts/orders/infrastructure/persistence/orders.tables";
import { paymentMethods, payments } from "../../../src/contexts/payment-control/infrastructure/persistence/payment-control.tables";
import { employees, payrollAdjustments, payrollRunEmployees, payrollRuns } from "../../../src/contexts/hr-payroll/infrastructure/persistence/hr-payroll.tables";
import { accounts, companyPostingAccounts, journalEntries, journalEntryLines } from "../../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { purchases } from "../../../src/contexts/purchases/infrastructure/persistence/purchases.tables";
import { createSecondUser } from "../helpers/second-user";
import { truncate } from "../helpers/db";

const ADMIN_EMAIL = "admin-shift-reconciliation-e2e@jest.test";
const ACCOUNTANT_EMAIL = "accountant-recon-jest@satamoni.test";
const CASHIER_NAME = "كاشير-تقفيل-جست";

describe("Shifts: accountant reconciliation of a closed shift", () => {
  let app: INestApplication;
  let db: Database;
  let adminToken: string;
  let adminId: string;
  let branchId: string;
  let cashMethodId: string;
  let visaMethodId: string;
  const orderIds: string[] = [];
  let accountantToken = "";
  const insertedMappingIds: string[] = [];
  const roleCode: Record<string, string> = {};

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    db = app.get<Database>(DATABASE);

    const { UserRepository } = await import("../../../src/contexts/identity-access/infrastructure/persistence/user.repository");
    const { User } = await import("../../../src/contexts/identity-access/domain/user.aggregate");
    const { BcryptPasswordHasher } = await import("../../../src/contexts/identity-access/infrastructure/security/bcrypt-password-hasher");
    const { BranchRepository } = await import("../../../src/contexts/branches/infrastructure/persistence/branch.repository");
    const { Branch } = await import("../../../src/contexts/branches/domain/branch.aggregate");

    const admin = User.register({
      name: CASHIER_NAME,
      email: ADMIN_EMAIL,
      passwordHash: await new BcryptPasswordHasher().hash("12345678"),
      roles: ["admin"],
    });
    await new UserRepository(db).save(admin);
    adminId = admin.id;
    adminToken = (await request(app.getHttpServer()).post("/auth/login").send({ email: ADMIN_EMAIL, password: "12345678" })).body.token;

    const branch = Branch.register({ name: "فرع تقفيل-جست" });
    await new BranchRepository(db).save(branch);
    branchId = branch.id;

    const [cash] = await db.insert(paymentMethods).values({ name: "كاش-جست", kind: "cash" }).returning({ id: paymentMethods.id });
    const [visa] = await db
      .insert(paymentMethods)
      .values({ name: "فيزا-جست", kind: "card_or_wallet", settlement_channel: "visa_pos" })
      .returning({ id: paymentMethods.id });
    cashMethodId = cash.id;
    visaMethodId = visa.id;

    // دليل الحسابات الافتراضي من الـ migrations مش رابط فروق الكاش والرواتب؛ نربطها لو ناقصة
    const [{ companyId }] = await db.select({ companyId: branches.company_id }).from(branches).where(eq(branches.id, branchId));
    const wanted: Record<string, string> = { cash_variance: "6.9.1", salaries_expense: "6.1.1", salaries_payable: "2.1.3", employee_advances: "1.1.7.1" };
    for (const [role, code] of Object.entries(wanted)) {
      const [existing] = await db
        .select({ code: accounts.code })
        .from(companyPostingAccounts)
        .innerJoin(accounts, eq(accounts.id, companyPostingAccounts.account_id))
        .where(and(eq(companyPostingAccounts.company_id, companyId), eq(companyPostingAccounts.role, role), isNull(companyPostingAccounts.branch_id)));
      if (existing) {
        roleCode[role] = existing.code;
        continue;
      }
      const [account] = await db.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.company_id, companyId), eq(accounts.code, code)));
      const [row] = await db.insert(companyPostingAccounts).values({ company_id: companyId, role, account_id: account.id }).returning({ id: companyPostingAccounts.id });
      insertedMappingIds.push(row.id);
      roleCode[role] = code;
    }
  });

  afterAll(async () => {
    // القيود المرحّلة محمية من الحذف سطر بسطر؛ زي باقي الاختبارات نفرّغ جداول القيود
    await truncate(db, journalEntryLines, journalEntries);
    if (insertedMappingIds.length) await db.delete(companyPostingAccounts).where(inArray(companyPostingAccounts.id, insertedMappingIds));
    const employeeRows = await db.select({ id: employees.id }).from(employees).where(eq(employees.user_id, adminId));
    await db.update(cashierShifts).set({ shortage_adjustment_id: null, shortage_purchase_id: null }).where(eq(cashierShifts.branch_id, branchId));
    await db.delete(purchases).where(eq(purchases.branch_id, branchId));
    if (employeeRows.length) {
      const runRows = await db.select({ id: payrollRunEmployees.payroll_run_id }).from(payrollRunEmployees).where(inArray(payrollRunEmployees.employee_id, employeeRows.map((row) => row.id)));
      await db.update(payrollAdjustments).set({ payroll_run_id: null }).where(inArray(payrollAdjustments.employee_id, employeeRows.map((row) => row.id)));
      if (runRows.length) {
        await truncate(db, payrollRunEmployees, payrollRuns);
      }
      await db.delete(payrollAdjustments).where(inArray(payrollAdjustments.employee_id, employeeRows.map((row) => row.id)));
      await db.delete(employees).where(eq(employees.user_id, adminId));
    }
    if (orderIds.length) {
      await db.delete(payments).where(inArray(payments.order_id, orderIds));
      await db.delete(orders).where(inArray(orders.id, orderIds));
    }
    await db.delete(paymentMethods).where(inArray(paymentMethods.id, [cashMethodId, visaMethodId]));
    await db.delete(cashierShifts).where(eq(cashierShifts.branch_id, branchId));
    await db.delete(branches).where(eq(branches.id, branchId));
    await db.delete(users).where(inArray(users.email, [ADMIN_EMAIL, ACCOUNTANT_EMAIL]));
    await app.close();
  });

  async function placePaidOrder(total: number, methodId: string, methodKind: string, status = "completed") {
    const orderId = randomUUID();
    await db.insert(orders).values({ id: orderId, branch_id: branchId, order_type: "takeaway", total, subtotal: total, status, created_by: adminId });
    await db.insert(payments).values({ order_id: orderId, branch_id: branchId, payment_method_id: methodId, method_kind: methodKind, amount: total });
    orderIds.push(orderId);
  }

  test("an accountant can list branches to pick one and see its closed shifts", async () => {
    const accountant = await createSecondUser(app, ACCOUNTANT_EMAIL, "accountant");
    accountantToken = accountant.token;
    const auth = { Authorization: `Bearer ${accountant.token}` };
    const list = await request(app.getHttpServer()).get("/branches").set(auth);
    expect(list.status).toBe(200);
    expect(list.body.map((b: { id: string }) => b.id)).toContain(branchId);
    const shifts = await request(app.getHttpServer()).get("/shifts").query({ branchId, status: "CLOSED" }).set(auth);
    expect(shifts.status).toBe(200);
  });

  test("counts an order with no payment method as drawer cash, like the sale entry does (talabat stays out)", async () => {
    const server = app.getHttpServer();
    const auth = { Authorization: `Bearer ${adminToken}` };
    const opened = await request(server).post("/shifts/open").set(auth).send({ branchId, openingCash: 500 });
    expect(opened.status).toBe(201);
    const shiftId = opened.body.id as string;

    const unpaidPos = randomUUID();
    const unpaidTalabat = randomUUID();
    await db.insert(orders).values([
      { id: unpaidPos, branch_id: branchId, order_type: "takeaway", total: 280, subtotal: 280, status: "preparing", created_by: adminId },
      { id: unpaidTalabat, branch_id: branchId, order_type: "delivery", source: "talabat", total: 90, subtotal: 90, status: "completed", created_by: adminId },
    ]);
    orderIds.push(unpaidPos, unpaidTalabat);
    await placePaidOrder(120, visaMethodId, "card_or_wallet");

    const preview = await request(server).get(`/shifts/${shiftId}/preview`).set(auth);
    expect(preview.status).toBe(200);
    expect(preview.body.cashSales).toBe(280);
    expect(preview.body.cardSales).toBe(120);
    expect(preview.body.otherSales).toBe(90);
    expect(preview.body.expectedCash).toBe(780);

    const closed = await request(server).post(`/shifts/${shiftId}/close`).set(auth).send({ actualCash: 780 });
    expect(closed.status).toBe(201);
    expect(closed.body.cashVariance).toBe(0);

    await db.delete(payments).where(inArray(payments.order_id, orderIds));
    await db.delete(orders).where(inArray(orders.id, orderIds));
    orderIds.length = 0;
  });

  test("lists every order with its payment, totals each method and charges the shortage to the cashier", async () => {
    const server = app.getHttpServer();
    const auth = { Authorization: `Bearer ${adminToken}` };

    const opened = await request(server).post("/shifts/open").set(auth).send({ branchId, openingCash: 50 });
    expect(opened.status).toBe(201);
    const shiftId = opened.body.id as string;

    await placePaidOrder(100, cashMethodId, "cash");
    await placePaidOrder(250, visaMethodId, "card_or_wallet");
    await placePaidOrder(40, cashMethodId, "cash", "cancelled");

    const early = await request(server).post(`/shifts/${shiftId}/reconcile`).set(auth).send({ shortageAmount: 0 });
    expect(early.status).toBe(409);

    const closed = await request(server).post(`/shifts/${shiftId}/close`).set(auth).send({ actualCash: 140 });
    expect(closed.status).toBe(201);
    if (closed.body.status === "PENDING_REVIEW") {
      const reviewed = await request(server).post(`/shifts/${shiftId}/review`).set(auth).send({ decision: "approve" });
      expect(reviewed.status).toBe(201);
    }

    const view = await request(server).get(`/shifts/${shiftId}/reconciliation`).set(auth);
    expect(view.status).toBe(200);
    expect(view.body.shift.reconciliationStatus).toBe("PENDING");
    expect(view.body.shift.cashierName).toBe(CASHIER_NAME);
    expect(view.body.orders).toBeUndefined();

    const firstPage = await request(server).get(`/shifts/${shiftId}/orders`).query({ paginate: 1, limit: 2, offset: 0 }).set(auth);
    expect(firstPage.status).toBe(200);
    expect(firstPage.body.total).toBe(3);
    expect(firstPage.body.items).toHaveLength(2);
    const secondPage = await request(server).get(`/shifts/${shiftId}/orders`).query({ paginate: 1, limit: 2, offset: 2 }).set(auth);
    expect(secondPage.body.items).toHaveLength(1);
    expect(secondPage.body.items[0].status).toBe("cancelled");
    const pagedIds = [...firstPage.body.items, ...secondPage.body.items].map((order: { orderId: string }) => order.orderId);
    expect(new Set(pagedIds)).toEqual(new Set(orderIds));
    expect(view.body.methodTotals).toEqual([
      expect.objectContaining({ paymentMethodId: visaMethodId, name: "فيزا-جست", orderCount: 1, total: 250 }),
      expect.objectContaining({ paymentMethodId: cashMethodId, name: "كاش-جست", orderCount: 1, total: 100 }),
    ]);
    expect(view.body.cancelledOrderCount).toBe(1);
    expect(view.body.grandTotal).toBe(350);
    expect(view.body.suggestedShortage).toBe(10);
    expect(view.body.employee).toBeNull();

    const noChoice = await request(server).post(`/shifts/${shiftId}/reconcile`).set(auth).send({ shortageAmount: 10 });
    expect(noChoice.status).toBe(400);

    const noEmployee = await request(server)
      .post(`/shifts/${shiftId}/reconcile`)
      .set(auth)
      .send({ shortageAmount: 10, shortageResolution: "CASHIER_ADVANCE" });
    expect(noEmployee.status).toBe(400);

    const [employee] = await db.insert(employees).values({ name: "موظف كاشير-جست", user_id: adminId }).returning({ id: employees.id });

    const reconciled = await request(server)
      .post(`/shifts/${shiftId}/reconcile`)
      .set(auth)
      .send({ shortageAmount: 10, shortageResolution: "CASHIER_ADVANCE", notes: "عجز درج" });
    expect(reconciled.status).toBe(201);
    expect(reconciled.body.reconciliationStatus).toBe("RECONCILED");
    expect(reconciled.body.shortageAmount).toBe(10);
    expect(reconciled.body.shortageResolution).toBe("CASHIER_ADVANCE");
    expect(reconciled.body.shortagePurchaseId).toBeNull();

    const [adjustment] = await db.select().from(payrollAdjustments).where(eq(payrollAdjustments.employee_id, employee.id));
    expect(reconciled.body.shortageAdjustmentId).toBe(adjustment.id);
    expect(adjustment.adjustment_type).toBe("advance");
    expect(Number(adjustment.amount)).toBe(10);
    expect(adjustment.status).toBe("ACTIVE");

    const again = await request(server).post(`/shifts/${shiftId}/reconcile`).set(auth).send({ shortageAmount: 0 });
    expect(again.status).toBe(409);

    const list = await request(server).get("/shifts").query({ branchId, reconciliationStatus: "RECONCILED" }).set(auth);
    expect(list.status).toBe(200);
    expect(list.body.map((shift: { id: string }) => shift.id)).toEqual([shiftId]);
    expect(list.body[0].cashierName).toBe(CASHIER_NAME);
  });

  test("settles a shortage as a cash purchase without charging the cashier", async () => {
    const server = app.getHttpServer();
    const auth = { Authorization: `Bearer ${adminToken}` };

    const opened = await request(server).post("/shifts/open").set(auth).send({ branchId, openingCash: 50 });
    expect(opened.status).toBe(201);
    const shiftId = opened.body.id as string;

    const closed = await request(server).post(`/shifts/${shiftId}/close`).set(auth).send({ actualCash: 35 });
    expect(closed.status).toBe(201);
    if (closed.body.status === "PENDING_REVIEW") {
      await request(server).post(`/shifts/${shiftId}/review`).set(auth).send({ decision: "approve" });
    }

    const adjustmentsBefore = await db.select({ id: payrollAdjustments.id }).from(payrollAdjustments);

    const noDescription = await request(server)
      .post(`/shifts/${shiftId}/reconcile`)
      .set(auth)
      .send({ shortageAmount: 15, shortageResolution: "PURCHASE" });
    expect(noDescription.status).toBe(400);

    const reconciled = await request(server)
      .post(`/shifts/${shiftId}/reconcile`)
      .set(auth)
      .send({ shortageAmount: 15, shortageResolution: "PURCHASE", purchaseDescription: "عيش وخضار" });
    expect(reconciled.status).toBe(201);
    expect(reconciled.body.shortageResolution).toBe("PURCHASE");
    expect(reconciled.body.shortageAdjustmentId).toBeNull();

    const [purchase] = await db.select().from(purchases).where(eq(purchases.id, reconciled.body.shortagePurchaseId));
    expect(purchase.branch_id).toBe(branchId);
    expect(purchase.category).toBe("عيش وخضار");
    expect(Number(purchase.amount)).toBe(15);
    expect(purchase.status).toBe("CONFIRMED");

    const adjustmentsAfter = await db.select({ id: payrollAdjustments.id }).from(payrollAdjustments);
    expect(adjustmentsAfter).toHaveLength(adjustmentsBefore.length);
  });

  async function entryLines(sourceType: string, sourceId: string) {
    return db
      .select({ status: journalEntries.status, code: accounts.code, debit: journalEntryLines.debit, credit: journalEntryLines.credit })
      .from(journalEntries)
      .innerJoin(journalEntryLines, eq(journalEntryLines.journal_entry_id, journalEntries.id))
      .innerJoin(accounts, eq(accounts.id, journalEntryLines.account_id))
      .where(and(eq(journalEntries.source_type, sourceType), eq(journalEntries.source_id, sourceId)));
  }

  async function closeWithShortage(shortage: number): Promise<string> {
    const server = app.getHttpServer();
    const auth = { Authorization: `Bearer ${adminToken}` };
    const opened = await request(server).post("/shifts/open").set(auth).send({ branchId, openingCash: 100 });
    expect(opened.status).toBe(201);
    const closed = await request(server).post(`/shifts/${opened.body.id}/close`).set(auth).send({ actualCash: 100 - shortage });
    expect(closed.status).toBe(201);
    if (closed.body.status === "PENDING_REVIEW") {
      await request(server).post(`/shifts/${opened.body.id}/review`).set(auth).send({ decision: "approve" });
    }
    return opened.body.id as string;
  }

  test("a shortage charged to the cashier moves to employee advances and is cleared by payroll at full salary cost", async () => {
    const server = app.getHttpServer();
    const auth = { Authorization: `Bearer ${adminToken}` };
    const [employee] = await db.select({ id: employees.id }).from(employees).where(eq(employees.user_id, adminId));
    expect(employee).toBeDefined();

    const shiftId = await closeWithShortage(15);
    const reconciled = await request(server).post(`/shifts/${shiftId}/reconcile`).set(auth).send({ shortageAmount: 15, shortageResolution: "CASHIER_ADVANCE" });
    expect(reconciled.status).toBe(201);
    const adjustmentId = reconciled.body.shortageAdjustmentId as string;

    const advanceEntry = await entryLines("shift_shortage_advance", adjustmentId);
    expect(advanceEntry).toHaveLength(2);
    expect(advanceEntry.find((l) => Number(l.debit) === 15)?.code).toBe(roleCode.employee_advances);
    expect(advanceEntry.find((l) => Number(l.credit) === 15)?.code).toBe(roleCode.cash_variance);

    // السلفة تتخصم في رواتب شهر معزول عن باقي الاختبارات
    await db.update(payrollAdjustments).set({ entry_date: new Date(2034, 2, 10) }).where(eq(payrollAdjustments.id, adjustmentId));
    const run = await request(server).post("/hr/payroll-runs").set(auth).send({ year: 2034, month: 3, employees: [{ employeeId: employee.id, grossPay: 1000 }] });
    expect(run.status).toBe(201);
    const approved = await request(server).post(`/hr/payroll-runs/${run.body.id}/approve`).set({ Authorization: `Bearer ${accountantToken}` });
    expect(approved.status).toBe(201);

    const payroll = await entryLines("payroll_run", run.body.id);
    const byName = Object.fromEntries(payroll.map((l) => [l.code, { debit: Number(l.debit), credit: Number(l.credit) }]));
    expect(byName[roleCode.salaries_expense]).toEqual({ debit: 1000, credit: 0 });
    expect(byName[roleCode.salaries_payable]).toEqual({ debit: 0, credit: 985 });
    expect(byName[roleCode.employee_advances]).toEqual({ debit: 0, credit: 15 });
  });

  test("cancelling a shortage advance before payroll puts the shortage back on the company", async () => {
    const server = app.getHttpServer();
    const auth = { Authorization: `Bearer ${adminToken}` };
    const shiftId = await closeWithShortage(5);
    const reconciled = await request(server).post(`/shifts/${shiftId}/reconcile`).set(auth).send({ shortageAmount: 5, shortageResolution: "CASHIER_ADVANCE" });
    expect(reconciled.status).toBe(201);
    const adjustmentId = reconciled.body.shortageAdjustmentId as string;

    const cancelled = await request(server).post(`/hr/adjustments/${adjustmentId}/cancel`).set(auth).send({ reason: "اتضح إن العجز غلطة عد" });
    expect(cancelled.status).toBe(201);

    const lines = await entryLines("shift_shortage_advance", adjustmentId);
    expect(lines.every((l) => l.status === "REVERSED")).toBe(true);
    const [reversal] = await db.select({ id: journalEntries.id }).from(journalEntries).where(eq(journalEntries.reversal_of_entry_id, (await db.select({ id: journalEntries.id }).from(journalEntries).where(and(eq(journalEntries.source_type, "shift_shortage_advance"), eq(journalEntries.source_id, adjustmentId))))[0].id));
    expect(reversal).toBeDefined();
  });
});
