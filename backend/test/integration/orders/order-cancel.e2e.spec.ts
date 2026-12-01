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
});
