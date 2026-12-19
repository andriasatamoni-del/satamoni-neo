import "reflect-metadata";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { AppModule } from "../../../src/app.module";
import { DATABASE } from "../../../src/shared/database/database.module";
import type { Database } from "../../../src/shared/database/database.token";
import { branches } from "../../../src/contexts/branches/infrastructure/persistence/branches.tables";
import { menuItemVariants, menuItems } from "../../../src/contexts/catalog/infrastructure/persistence/catalog.tables";
import { deliveryAssignments, drivers } from "../../../src/contexts/delivery/infrastructure/persistence/delivery.tables";
import { users } from "../../../src/contexts/identity-access/infrastructure/persistence/identity-access.tables";
import { orderItems, orders } from "../../../src/contexts/orders/infrastructure/persistence/orders.tables";
import { printJobs } from "../../../src/contexts/printing/infrastructure/persistence/printing.tables";
import { businessDateString } from "../../../src/shared/time/business-date";
import { createSecondUser } from "../helpers/second-user";
import { markReadyForSale } from "../helpers/menu";

describe("GET /orders/tracking", () => {
  let app: INestApplication;
  let db: Database;
  let managerToken: string;
  let callCenterToken: string;
  let branchAId: string;
  let branchBId: string;
  let variantId: string;
  let menuItemId: string;
  let driverId: string;
  let otherDriverId: string;
  const ids: Record<string, string> = {};
  const emails = ["tracking-manager@jest.test", "tracking-callcenter@jest.test", "tracking-cashier@jest.test"];

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function placeOrder(branchId: string, extra: Record<string, unknown> = {}): Promise<string> {
    const res = await request(app.getHttpServer())
      .post("/orders")
      .set(auth(callCenterToken))
      .send({ branchId, orderType: "delivery", items: [{ variantId, quantity: 1 }], ...extra });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }

  async function advanceKitchen(orderId: string, ...steps: string[]) {
    for (const kitchenStatus of steps) {
      const res = await request(app.getHttpServer()).patch(`/orders/${orderId}/kitchen-status`).set(auth(managerToken)).send({ kitchenStatus });
      expect(res.status).toBe(200);
    }
  }

  async function assign(orderId: string, driver: string): Promise<string> {
    const res = await request(app.getHttpServer()).post("/delivery/assignments").set(auth(managerToken)).send({ orderId, driverId: driver });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }

  async function setStatus(orderId: string, status: string) {
    const res = await request(app.getHttpServer()).patch(`/orders/${orderId}/status`).set(auth(managerToken)).send({ status });
    expect(res.status).toBe(200);
  }

  const track = (token: string, query: Record<string, string | number> = {}) =>
    request(app.getHttpServer()).get("/orders/tracking").query(query).set(auth(token));

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    db = app.get<Database>(DATABASE);

    const { BranchRepository } = await import("../../../src/contexts/branches/infrastructure/persistence/branch.repository");
    const { Branch } = await import("../../../src/contexts/branches/domain/branch.aggregate");
    const branchA = Branch.register({ name: "فرع-أ-متابعة-جست" });
    const branchB = Branch.register({ name: "فرع-ب-متابعة-جست" });
    await new BranchRepository(db).save(branchA);
    await new BranchRepository(db).save(branchB);
    branchAId = branchA.id;
    branchBId = branchB.id;

    const { UserRepository } = await import("../../../src/contexts/identity-access/infrastructure/persistence/user.repository");
    const { User } = await import("../../../src/contexts/identity-access/domain/user.aggregate");
    const { BcryptPasswordHasher } = await import("../../../src/contexts/identity-access/infrastructure/security/bcrypt-password-hasher");
    const callCenter = User.register({
      name: "كول-سنتر-متابعة", email: emails[1], passwordHash: await new BcryptPasswordHasher().hash("12345678"), roles: ["callcenter"],
    });
    await new UserRepository(db).save(callCenter);
    callCenterToken = (await request(app.getHttpServer()).post("/auth/login").send({ email: emails[1], password: "12345678" })).body.token;
    managerToken = (await createSecondUser(app, emails[0], "branch_manager", branchAId)).token;

    const { MenuItemRepository } = await import("../../../src/contexts/catalog/infrastructure/persistence/menu-item.repository");
    const { MenuItem } = await import("../../../src/contexts/catalog/domain/menu-item.aggregate");
    const item = MenuItem.register({ name: "صنف-متابعة-جست" });
    const variant = item.addVariant({ label: "عادي", price: 50, talabatPrice: 50 });
    await new MenuItemRepository(db).save(item);
    await markReadyForSale(db, [item.id]);
    menuItemId = item.id;
    variantId = variant.id;

    const driver = await request(app.getHttpServer()).post("/delivery/drivers").set(auth(managerToken)).send({ name: "طيار-متابعة", phone: "01000000001", branchId: branchAId });
    driverId = driver.body.id;
    const otherDriver = await request(app.getHttpServer()).post("/delivery/drivers").set(auth(managerToken)).send({ name: "طيار-تاني-متابعة", branchId: branchAId });
    otherDriverId = otherDriver.body.id;

    ids.notStarted = await placeOrder(branchAId, { orderType: "takeaway", source: "callcenter", customerName: "عميل جديد", customerPhone: "01111111111" });
    ids.preparing = await placeOrder(branchAId, { customerName: "منى", addressDetails: "سموحة شارع 14" });
    ids.ready = await placeOrder(branchAId);
    await advanceKitchen(ids.ready, "READY");
    await assign(ids.ready, otherDriverId);
    ids.onTheWay = await placeOrder(branchAId);
    await advanceKitchen(ids.onTheWay, "READY");
    await assign(ids.onTheWay, driverId);
    await setStatus(ids.onTheWay, "out_for_delivery");
    ids.collected = await placeOrder(branchAId);
    await advanceKitchen(ids.collected, "READY");
    const collectedAssignment = await assign(ids.collected, driverId);
    await request(app.getHttpServer()).patch(`/delivery/assignments/${collectedAssignment}/status`).set(auth(managerToken)).send({ status: "OUT_FOR_DELIVERY" }).expect(200);
    await request(app.getHttpServer()).patch(`/delivery/assignments/${collectedAssignment}/status`).set(auth(managerToken)).send({ status: "DELIVERED", collectedAmount: 50 }).expect(200);
    await setStatus(ids.collected, "completed");
    ids.cancelled = await placeOrder(branchAId);
    await db.update(orders).set({ status: "cancelled" }).where(eq(orders.id, ids.cancelled));
    ids.otherBranch = await placeOrder(branchBId);
  });

  afterAll(async () => {
    const branchIds = [branchAId, branchBId];
    const orderIds = db.select({ id: orders.id }).from(orders).where(inArray(orders.branch_id, branchIds));
    await db.delete(deliveryAssignments).where(inArray(deliveryAssignments.branch_id, branchIds));
    await db.delete(drivers).where(inArray(drivers.branch_id, branchIds));
    await db.delete(printJobs).where(inArray(printJobs.branch_id, branchIds));
    await db.delete(orderItems).where(inArray(orderItems.order_id, orderIds));
    await db.delete(orders).where(inArray(orders.branch_id, branchIds));
    await db.delete(menuItemVariants).where(eq(menuItemVariants.item_id, menuItemId));
    await db.delete(menuItems).where(eq(menuItems.id, menuItemId));
    await db.delete(users).where(inArray(users.email, emails));
    await db.delete(branches).where(inArray(branches.id, branchIds));
    await app.close();
  });

  it("counts the branch's orders of today per stage, with the total value of the listed orders", async () => {
    const res = await track(managerToken);
    expect(res.status).toBe(200);
    expect(res.body.counts).toEqual({ not_started: 1, preparing: 1, ready: 1, on_the_way: 1, collected: 1, cancelled: 1, all: 6 });
    expect(res.body.total).toBe(6);
    expect(res.body.totalValue).toBe(300);
    expect(res.body.from).toBe(businessDateString());
    expect(res.body.to).toBe(businessDateString());
    expect(res.body.lateAfterMinutes).toBe(45);
    expect(res.body.items.every((o: { branchId: string }) => o.branchId === branchAId)).toBe(true);
    expect(res.body.drivers.map((d: { id: string }) => d.id).sort()).toEqual([driverId, otherDriverId].sort());
    expect(res.body.drivers.every((d: { branchId: string }) => d.branchId === branchAId)).toBe(true);
  });

  it("lists one stage with its driver and the driver's cash settlement state", async () => {
    const onTheWay = await track(managerToken, { stage: "on_the_way" });
    expect(onTheWay.body.items.map((o: { id: string }) => o.id)).toEqual([ids.onTheWay]);
    expect(onTheWay.body.items[0].assignment).toMatchObject({ driverId, driverName: "طيار-متابعة", driverPhone: "01000000001", status: "ASSIGNED", settled: false });
    expect(onTheWay.body.total).toBe(1);
    expect(onTheWay.body.totalValue).toBe(50);

    const collected = await track(managerToken, { stage: "collected" });
    expect(collected.body.items[0]).toMatchObject({ id: ids.collected, stage: "collected" });
    expect(collected.body.items[0].assignment).toMatchObject({ status: "DELIVERED", collectedAmount: 50, settled: false });
    expect(collected.body.items[0].assignment.deliveredAt).toEqual(expect.any(String));

    const ready = await track(managerToken, { stage: "ready" });
    expect(ready.body.items.map((o: { id: string }) => o.id)).toEqual([ids.ready]);
    expect(ready.body.items[0].kitchenReadyAt).toEqual(expect.any(String));
  });

  it("filters by driver, customer, order number and order type", async () => {
    const byDriver = await track(managerToken, { driverId });
    expect(byDriver.body.items.map((o: { id: string }) => o.id).sort()).toEqual([ids.onTheWay, ids.collected].sort());
    expect(byDriver.body.counts.all).toBe(2);

    const byPhone = await track(managerToken, { q: "0111111" });
    expect(byPhone.body.items.map((o: { id: string }) => o.id)).toEqual([ids.notStarted]);

    const byAddress = await track(managerToken, { q: "سموحة" });
    expect(byAddress.body.items.map((o: { id: string }) => o.id)).toEqual([ids.preparing]);

    const byNumber = await track(managerToken, { orderNo: ids.ready.slice(0, 8).toUpperCase() });
    expect(byNumber.body.items.map((o: { id: string }) => o.id)).toEqual([ids.ready]);

    const takeaway = await track(managerToken, { orderType: "takeaway" });
    expect(takeaway.body.items.map((o: { id: string }) => o.id)).toEqual([ids.notStarted]);
  });

  it("returns nothing for a day without orders", async () => {
    const res = await track(managerToken, { from: "2020-01-01", to: "2020-01-01" });
    expect(res.body.counts.all).toBe(0);
    expect(res.body.items).toEqual([]);
    expect(res.body.totalValue).toBe(0);
  });

  it("pages the list while the counts cover every matching order", async () => {
    const res = await track(managerToken, { limit: 2, offset: 0 });
    expect(res.body.items).toHaveLength(2);
    expect(res.body.total).toBe(6);
    expect(res.body.limit).toBe(2);
  });

  it("keeps a branch user on their own branch", async () => {
    const res = await track(managerToken, { branchId: branchBId });
    expect(res.status).toBe(403);
  });

  it("lets a company-wide user see every branch or pick one", async () => {
    const all = await track(callCenterToken);
    const listed = all.body.items.map((o: { id: string }) => o.id);
    expect(listed).toEqual(expect.arrayContaining([ids.otherBranch, ids.notStarted]));

    const branchB = await track(callCenterToken, { branchId: branchBId });
    expect(branchB.body.items.map((o: { id: string }) => o.id)).toEqual([ids.otherBranch]);
    expect(branchB.body.items[0].branchName).toBe("فرع-ب-متابعة-جست");
  });

  it("rejects an unknown stage", async () => {
    const res = await track(managerToken, { stage: "lost" });
    expect(res.status).toBe(400);
  });

  it("refuses an unauthenticated request", async () => {
    const res = await request(app.getHttpServer()).get("/orders/tracking");
    expect(res.status).toBe(401);
  });

  it("lets a cashier hand over an order and pick a payment method, but not cancel", async () => {
    const cashier = (await createSecondUser(app, emails[2], "cashier", branchAId)).token;
    expect((await request(app.getHttpServer()).get("/payment-control/payment-methods").set(auth(cashier))).status).toBe(200);
    // تقارير الدفع لسه مقفولة عليه
    expect((await request(app.getHttpServer()).get("/payment-control/exceptions").set(auth(cashier))).status).toBe(403);
    const orderId = await placeOrder(branchAId, { orderType: "takeaway" });
    expect((await request(app.getHttpServer()).patch(`/orders/${orderId}/cancel`).set(auth(cashier)).send({ reason: "تجربة" })).status).toBe(403);
    const done = await request(app.getHttpServer()).patch(`/orders/${orderId}/status`).set(auth(cashier)).send({ status: "completed" });
    expect(done.status).toBe(200);
    expect(done.body.status).toBe("completed");
  });
});
