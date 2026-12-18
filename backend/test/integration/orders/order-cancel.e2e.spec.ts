import request from "supertest";
import { eq } from "drizzle-orm";
import { orders } from "../../../src/contexts/orders/infrastructure/persistence/orders.tables";
import { accountBalance, auth, bootstrap, createOrder, ledgerImbalance, stockOf, teardown, type World } from "../phase31/harness";

jest.setTimeout(60000);

describe("Orders: manager cancellation with a reason (strict accounting)", () => {
  let world: World;

  beforeAll(async () => {
    world = await bootstrap("ordercancel");
  });

  afterAll(async () => {
    await teardown(world);
  });

  function cancel(orderId: string, token: string, body?: Record<string, unknown>) {
    const req = request(world.http()).patch(`/orders/${orderId}/cancel`).set(auth(token));
    return body ? req.send(body) : req;
  }

  test("only a manager cancels, a reason is required and is stored with who cancelled and when", async () => {
    const stockBefore = await stockOf(world, world.branchA);
    const salesBefore = await accountBalance(world, "4100");
    const created = await createOrder(world, world.tokens.cashierA);
    expect(created.status).toBe(201);
    const orderId = created.body.id as string;

    expect((await cancel(orderId, world.tokens.cashierA, { reason: "العميل لغى الطلب" })).status).toBe(403);
    expect((await cancel(orderId, world.tokens.managerB, { reason: "العميل لغى الطلب" })).status).toBe(404);
    expect((await cancel(orderId, world.tokens.managerA)).status).toBe(400);
    expect((await cancel(orderId, world.tokens.managerA, { reason: "   " })).status).toBe(400);
    expect((await cancel(orderId, world.tokens.managerA, { reason: "لا" })).status).toBe(400);
    expect((await cancel(orderId, world.tokens.managerA, { reason: "x".repeat(301) })).status).toBe(400);

    const [untouched] = await world.db.select({ status: orders.status }).from(orders).where(eq(orders.id, orderId));
    expect(untouched.status).toBe("preparing");

    const before = Date.now();
    const cancelled = await cancel(orderId, world.tokens.managerA, { reason: "  العميل لغى الطلب  " });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe("cancelled");
    expect(cancelled.body.cancellationReason).toBe("العميل لغى الطلب");

    const [row] = await world.db
      .select({ reason: orders.cancellation_reason, by: orders.cancelled_by, at: orders.cancelled_at })
      .from(orders)
      .where(eq(orders.id, orderId));
    expect(row.reason).toBe("العميل لغى الطلب");
    expect(row.by).toBe(world.userIds.managerA);
    expect(row.at!.getTime()).toBeGreaterThanOrEqual(before - 1000);

    expect(await stockOf(world, world.branchA)).toBe(stockBefore);
    expect(await accountBalance(world, "4100")).toBe(salesBefore);
    expect(await ledgerImbalance(world)).toBe(0);

    const again = await cancel(orderId, world.tokens.managerA, { reason: "مرة تانية" });
    expect(again.status).toBe(409);
    const [kept] = await world.db.select({ reason: orders.cancellation_reason }).from(orders).where(eq(orders.id, orderId));
    expect(kept.reason).toBe("العميل لغى الطلب");
  });

  test("a completed order can not be cancelled", async () => {
    const created = await createOrder(world, world.tokens.cashierA);
    const completed = await request(world.http()).patch(`/orders/${created.body.id}/status`).set(auth(world.tokens.managerA)).send({ status: "completed" });
    expect(completed.status).toBe(200);
    expect((await cancel(created.body.id, world.tokens.managerA, { reason: "العميل لغى الطلب" })).status).toBe(409);
  });

  test("editing an order cancels the old one and the replacement keeps its order number, all or nothing", async () => {
    const stockBefore = await stockOf(world, world.branchA);
    const created = await createOrder(world, world.tokens.cashierA, { quantity: 2 });
    expect(created.status).toBe(201);
    const original = created.body as { id: string; orderNumber: number };
    expect(original.orderNumber).toBeGreaterThanOrEqual(1001);
    const stockAfterOriginal = await stockOf(world, world.branchA);

    const edit = (token: string, quantity: number) =>
      request(world.http())
        .post("/orders")
        .set(auth(token))
        .send({
          branchId: world.branchA,
          orderType: "takeaway",
          items: [{ variantId: world.variantId, quantity }],
          paymentMethodId: world.cashMethodId,
          replacesOrderId: original.id,
        });

    // المحاسب يلغي بس، ميعدّلش
    expect((await edit(world.tokens.accountant, 1)).status).toBe(403);

    // الكاشير يعدّل (orders.edit) حتى لو ميقدرش يلغي
    const replaced = await edit(world.tokens.cashierA, 1);
    expect(replaced.status).toBe(201);
    expect(replaced.body.id).not.toBe(original.id);
    expect(replaced.body.orderNumber).toBe(original.orderNumber);
    expect(replaced.body.editedFromOrderId).toBe(original.id);

    const [old] = await world.db.select({ status: orders.status, reason: orders.cancellation_reason }).from(orders).where(eq(orders.id, original.id));
    expect(old).toEqual({ status: "cancelled", reason: "تعديل أوردر" });
    // المخزون: القديم رجع كله والجديد استهلك نص الكمية
    const perUnit = (stockBefore - stockAfterOriginal) / 2;
    expect(await stockOf(world, world.branchA)).toBeCloseTo(stockBefore - perUnit, 6);
    expect(await ledgerImbalance(world)).toBe(0);

    // تعديل أوردر ملغي بالفعل بيفشل كله ومفيش أوردر جديد بيتسجّل
    const ordersBefore = await world.db.select({ id: orders.id }).from(orders).where(eq(orders.branch_id, world.branchA));
    expect((await edit(world.tokens.managerA, 1)).status).toBe(409);
    const ordersAfter = await world.db.select({ id: orders.id }).from(orders).where(eq(orders.branch_id, world.branchA));
    expect(ordersAfter).toHaveLength(ordersBefore.length);
  });

  test("the accountant cancels orders, the cashier never can", async () => {
    const created = await createOrder(world, world.tokens.cashierA);
    expect(created.status).toBe(201);
    expect((await cancel(created.body.id, world.tokens.cashierA, { reason: "العميل لغى الطلب" })).status).toBe(403);
    const cancelled = await cancel(created.body.id, world.tokens.accountant, { reason: "العميل لغى الطلب" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe("cancelled");
    expect(await ledgerImbalance(world)).toBe(0);
  });

  test("an order the kitchen already finished (READY) can't be edited", async () => {
    const created = await createOrder(world, world.tokens.cashierA);
    expect(created.status).toBe(201);
    const accepted = await request(world.http()).patch(`/orders/${created.body.id}/kitchen-status`).set(auth(world.tokens.managerA)).send({ kitchenStatus: "READY" });
    expect(accepted.status).toBe(200);
    const edit = await request(world.http())
      .post("/orders")
      .set(auth(world.tokens.cashierA))
      .send({ branchId: world.branchA, orderType: "takeaway", items: [{ variantId: world.variantId, quantity: 1 }], paymentMethodId: world.cashMethodId, replacesOrderId: created.body.id });
    expect(edit.status).toBe(409);
    const [old] = await world.db.select({ status: orders.status }).from(orders).where(eq(orders.id, created.body.id));
    expect(old.status).toBe("preparing");
  });
});
