import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { customers } from "../../../src/contexts/customers/infrastructure/persistence/customers.tables";
import { journalEntries } from "../../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { cashierShifts } from "../../../src/contexts/shifts/infrastructure/persistence/shifts.tables";
import { orders } from "../../../src/contexts/orders/infrastructure/persistence/orders.tables";
import { auth, bootstrap, journalsFor, ledgerImbalance, accountBalance, purge, stockOf, teardown, RECIPE_QTY, VARIANT_PRICE, type World } from "../phase31/harness";

jest.setTimeout(60000);

describe("Call center phone orders (strict accounting)", () => {
  let world: World;
  let callcenterToken: string;
  let callcenterId: string;
  const customerIds: string[] = [];
  const areaIds: string[] = [];

  beforeAll(async () => {
    world = await bootstrap("callcenter");
    const { UserRepository } = await import("../../../src/contexts/identity-access/infrastructure/persistence/user.repository");
    const { User } = await import("../../../src/contexts/identity-access/domain/user.aggregate");
    const { BcryptPasswordHasher } = await import("../../../src/contexts/identity-access/infrastructure/security/bcrypt-password-hasher");
    const email = "callcenter-agent@p31.jest.test";
    const agent = User.register({ name: "موظف كول سنتر", email, passwordHash: await new BcryptPasswordHasher().hash("12345678"), roles: ["callcenter"] });
    await new UserRepository(world.db).save(agent);
    callcenterId = agent.id;
    world.userIds.callcenter = agent.id;
    callcenterToken = (await request(world.http()).post("/auth/login").send({ email, password: "12345678" })).body.token;
  });

  afterAll(async () => {
    await purge(world.db, "delivery_areas", areaIds);
    await purge(world.db, "customers", customerIds);
    await teardown(world);
  });

  async function registerCustomer(phone: string, withAddress = true) {
    const res = await request(world.http())
      .post("/customers")
      .set(auth(callcenterToken))
      .send({
        name: `عميل تليفون ${phone}`,
        phone,
        addresses: withAddress
          ? [{ label: "البيت", area: "مدينة نصر", street: "عباس العقاد", building: "12", floor: "3", apartment: "7", distinguishingMark: "جنب الصيدلية", isDefault: true }]
          : undefined,
      });
    expect(res.status).toBe(201);
    customerIds.push(res.body.id);
    return res.body as { id: string; phones: { phone: string }[]; addresses: { id: string; addressDetails: string }[] };
  }

  function phoneOrder(body: Record<string, unknown>) {
    return request(world.http())
      .post("/orders")
      .set(auth(callcenterToken))
      .send({ orderType: "delivery", source: "callcenter", items: [{ variantId: world.variantId, quantity: 2 }], paymentMethodId: world.cashMethodId, ...body });
  }

  test("places a delivery order for the chosen branch with the customer's saved address and walks it to delivered", async () => {
    const http = world.http();
    const customer = await registerCustomer("01001234567");

    const found = await request(http).get("/customers/lookup").query({ q: "01001234567" }).set(auth(callcenterToken));
    expect(found.status).toBe(200);
    expect(found.body.map((c: { id: string }) => c.id)).toContain(customer.id);

    const stockBefore = await stockOf(world, world.branchB);
    const created = await phoneOrder({ branchId: world.branchB, customerId: customer.id, customerAddressId: customer.addresses[0].id, customerNotes: "من غير بصل" });
    expect(created.status).toBe(201);
    const order = created.body;
    expect(order.branchId).toBe(world.branchB);
    expect(order.createdBy).toBe(callcenterId);
    expect(order.customerId).toBe(customer.id);
    expect(order.customerName).toBe("عميل تليفون 01001234567");
    expect(order.customerPhone).toBe("01001234567");
    expect(order.addressDetails).toContain(customer.addresses[0].addressDetails);
    expect(order.addressDetails).toContain("علامة مميزة: جنب الصيدلية");
    expect(order.status).toBe("preparing");
    expect(order.kitchenStatus).toBe("NEW");
    expect(order.total).toBe(2 * VARIANT_PRICE);

    expect(await stockOf(world, world.branchB)).toBe(stockBefore - 2 * RECIPE_QTY);
    const [sale] = await world.db
      .select({ branch_id: journalEntries.branch_id })
      .from(journalEntries)
      .where(and(eq(journalEntries.source_type, "order_sale"), eq(journalEntries.source_id, order.id)));
    expect(sale?.branch_id).toBe(world.branchB);
    expect(await ledgerImbalance(world)).toBe(0);

    const branchBList = await request(http).get("/orders").set(auth(world.tokens.managerB));
    expect((branchBList.body.items ?? branchBList.body).map((o: { id: string }) => o.id)).toContain(order.id);
    const branchAList = await request(http).get("/orders").set(auth(world.tokens.managerA));
    expect((branchAList.body.items ?? branchAList.body).map((o: { id: string }) => o.id)).not.toContain(order.id);
    const board = await request(http).get("/orders/kitchen-board").set(auth(world.tokens.cashierB));
    expect(board.body.map((o: { id: string }) => o.id)).toContain(order.id);

    expect((await request(http).patch(`/orders/${order.id}/status`).set(auth(callcenterToken)).send({ status: "completed" })).status).toBe(403);
    expect((await request(http).patch(`/orders/${order.id}/cancel`).set(auth(callcenterToken))).status).toBe(403);
    expect((await request(http).patch(`/orders/${order.id}/status`).set(auth(world.tokens.managerA)).send({ status: "completed" })).status).toBe(404);

    for (const kitchenStatus of ["PREPARING", "READY"]) {
      const res = await request(http).patch(`/orders/${order.id}/kitchen-status`).set(auth(world.tokens.cashierB)).send({ kitchenStatus });
      expect(res.status).toBe(200);
    }
    const out = await request(http).patch(`/orders/${order.id}/status`).set(auth(world.tokens.managerB)).send({ status: "out_for_delivery" });
    expect(out.status).toBe(200);
    expect(out.body.status).toBe("out_for_delivery");
    const delivered = await request(http).patch(`/orders/${order.id}/status`).set(auth(world.tokens.managerB)).send({ status: "completed" });
    expect(delivered.status).toBe(200);
    expect(delivered.body.status).toBe("completed");

    const reopen = await request(http).patch(`/orders/${order.id}/status`).set(auth(world.tokens.managerB)).send({ status: "preparing" });
    expect(reopen.status).toBe(409);
  });

  test("a cancelled phone order returns the stock and reverses the sale journal once", async () => {
    const http = world.http();
    const customer = await registerCustomer("01112223334");
    const stockBefore = await stockOf(world, world.branchA);
    const salesBefore = await accountBalance(world, "4100");

    const created = await phoneOrder({ branchId: world.branchA, customerId: customer.id, customerAddressId: customer.addresses[0].id });
    expect(created.status).toBe(201);
    const orderId = created.body.id as string;
    expect(await accountBalance(world, "4100")).toBe(salesBefore - 2 * VARIANT_PRICE);

    expect((await request(http).patch(`/orders/${orderId}/cancel`).set(auth(world.tokens.managerB)).send({ reason: "العميل لغى الطلب" })).status).toBe(404);

    const cancelled = await request(http).patch(`/orders/${orderId}/cancel`).set(auth(world.tokens.managerA)).send({ reason: "العميل لغى الطلب" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe("cancelled");
    expect(await stockOf(world, world.branchA)).toBe(stockBefore);
    expect(await accountBalance(world, "4100")).toBe(salesBefore);
    expect(await ledgerImbalance(world)).toBe(0);

    const again = await request(http).patch(`/orders/${orderId}/cancel`).set(auth(world.tokens.managerA)).send({ reason: "العميل لغى الطلب" });
    expect(again.status).toBe(409);
    expect(await accountBalance(world, "4100")).toBe(salesBefore);
    const saleJournals = await journalsFor(world, "order_sale", orderId);
    expect(saleJournals.filter((j) => j.reversal_of_entry_id === null)).toHaveLength(1);
  });

  test("refuses a delivery without an address, an address or phone of another customer, and an unknown branch", async () => {
    const withAddress = await registerCustomer("01234567890");
    const other = await registerCustomer("01098765432");
    const noAddress = await registerCustomer("01555555555", false);

    const missingAddress = await phoneOrder({ branchId: world.branchA, customerId: noAddress.id });
    expect(missingAddress.status).toBe(400);

    const foreignAddress = await phoneOrder({ branchId: world.branchA, customerId: withAddress.id, customerAddressId: other.addresses[0].id });
    expect([400, 404]).toContain(foreignAddress.status);

    const foreignPhone = await phoneOrder({ branchId: world.branchA, customerId: withAddress.id, customerAddressId: withAddress.addresses[0].id, customerPhone: "01098765432" });
    expect([400, 404]).toContain(foreignPhone.status);

    const missingCustomer = await phoneOrder({ branchId: world.branchA, customerId: "00000000-0000-4000-8000-000000000000" });
    expect([400, 404]).toContain(missingCustomer.status);

    const unknownBranch = await phoneOrder({ branchId: "00000000-0000-4000-8000-000000000001", customerId: withAddress.id, customerAddressId: withAddress.addresses[0].id });
    expect(unknownBranch.status).toBeGreaterThanOrEqual(400);

    const stored = await world.db.select({ id: customers.id }).from(customers).where(inArray(customers.id, [withAddress.id, other.id, noAddress.id]));
    expect(stored).toHaveLength(3);
  });

  test("a takeaway phone order keeps the customer but drops the address", async () => {
    const customer = await registerCustomer("01011112222");
    const created = await phoneOrder({ orderType: "takeaway", branchId: world.branchA, customerId: customer.id, customerAddressId: customer.addresses[0].id });
    expect(created.status).toBe(201);
    expect(created.body.customerId).toBe(customer.id);
    expect(created.body.addressDetails).toBeNull();
  });

  async function createArea(body: Record<string, unknown>) {
    const res = await request(world.http()).post("/delivery-areas").set(auth(world.tokens.admin)).send(body);
    if (res.status === 201) areaIds.push(res.body.id);
    return res;
  }

  test("only area managers maintain delivery areas; the call center reads them to route orders", async () => {
    const http = world.http();
    const created = await createArea({ name: "  سموحة ", branchId: world.branchB, deliveryFee: 15 });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: "سموحة", branchId: world.branchB, deliveryFee: 15, isActive: true });

    expect((await createArea({ name: "سموحة", branchId: world.branchA })).status).toBe(409);
    expect((await createArea({ name: "ميامي", deliveryFee: -1 })).status).toBe(400);
    expect((await createArea({ name: "ميامي", branchId: "00000000-0000-4000-8000-000000000009" })).status).toBe(404);

    expect((await request(http).post("/delivery-areas").set(auth(callcenterToken)).send({ name: "العصافرة قبلي" })).status).toBe(403);
    expect((await request(http).patch(`/delivery-areas/${created.body.id}`).set(auth(callcenterToken)).send({ deliveryFee: 0 })).status).toBe(403);

    const listed = await request(http).get("/delivery-areas").set(auth(callcenterToken));
    expect(listed.status).toBe(200);
    expect(listed.body.map((a: { id: string }) => a.id)).toContain(created.body.id);

    const moved = await request(http).patch(`/delivery-areas/${created.body.id}`).set(auth(world.tokens.admin)).send({ branchId: world.branchA, deliveryFee: 20 });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ branchId: world.branchA, deliveryFee: 20 });
  });

  test("a call center order takes the area's delivery fee, is tagged callcenter and needs no cashier shift", async () => {
    const http = world.http();
    const area = (await createArea({ name: "محرم بك البحري", branchId: world.branchA, deliveryFee: 12.5 })).body;
    const customer = await registerCustomer("01200000001");
    expect(await world.db.select({ id: cashierShifts.id }).from(cashierShifts).where(eq(cashierShifts.user_id, callcenterId))).toHaveLength(0);

    const salesBefore = await accountBalance(world, "4100");
    const expectedDeliveryAt = new Date(Date.now() + 45 * 60_000).toISOString();
    const created = await phoneOrder({
      source: "callcenter",
      branchId: world.branchA,
      customerId: customer.id,
      customerAddressId: customer.addresses[0].id,
      deliveryAreaId: area.id,
      expectedDeliveryAt,
      customerNotes: "الجرس بايظ",
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ source: "callcenter", branchId: world.branchA, createdBy: callcenterId, deliveryFee: 12.5, deliveryAreaId: area.id });
    expect(created.body.total).toBe(2 * VARIANT_PRICE + 12.5);
    expect(new Date(created.body.expectedDeliveryAt).toISOString()).toBe(expectedDeliveryAt);
    // رسوم التوصيل بقت بتتقيّد في حساب إيراد رسوم التوصيل، والمبيعات بتاخد قيمة الأصناف بس
    expect(await accountBalance(world, "4100")).toBe(salesBefore - 2 * VARIANT_PRICE);
    expect(await ledgerImbalance(world)).toBe(0);

    const branchList = await request(http).get("/orders").query({ source: "callcenter" }).set(auth(world.tokens.managerA));
    expect((branchList.body.items ?? branchList.body).map((o: { id: string }) => o.id)).toContain(created.body.id);
    const board = await request(http).get("/orders/kitchen-board").set(auth(world.tokens.cashierA));
    expect(board.body.map((o: { id: string }) => o.id)).toContain(created.body.id);

    const history = await request(http).get("/orders").query({ customerId: customer.id, paginate: 1, limit: 5 }).set(auth(callcenterToken));
    expect(history.status).toBe(200);
    expect(history.body.items.map((o: { id: string }) => o.id)).toEqual([created.body.id]);

    const found = await request(http).get("/customers/lookup").query({ q: "01200000001" }).set(auth(callcenterToken));
    expect(found.body[0].addresses[0].area).toBe("مدينة نصر");
  });

  test("the delivery fee can be overridden only with the override permission, and only on deliveries", async () => {
    const http = world.http();
    const area = (await createArea({ name: "سيدي جابر", branchId: world.branchB, deliveryFee: 10 })).body;
    const customer = await registerCustomer("01200000002");
    const base = { source: "callcenter", branchId: world.branchB, customerId: customer.id, customerAddressId: customer.addresses[0].id, deliveryAreaId: area.id };

    const denied = await phoneOrder({ ...base, deliveryFee: 0 });
    expect(denied.status).toBe(403);

    const overridden = await request(http)
      .post("/orders")
      .set(auth(world.tokens.admin))
      .send({ orderType: "delivery", items: [{ variantId: world.variantId, quantity: 1 }], ...base, deliveryFee: 0 });
    expect(overridden.status).toBe(201);
    expect(overridden.body).toMatchObject({ deliveryFee: 0, total: VARIANT_PRICE });

    const takeaway = await phoneOrder({ ...base, orderType: "takeaway" });
    expect(takeaway.status).toBe(201);
    expect(takeaway.body).toMatchObject({ deliveryFee: 0, deliveryAreaId: null, total: 2 * VARIANT_PRICE });

    await request(http).patch(`/delivery-areas/${area.id}`).set(auth(world.tokens.admin)).send({ isActive: false });
    expect((await phoneOrder({ ...base })).status).toBe(400);
  });

  test("a cashier can not tag an order as a call center order", async () => {
    const res = await request(world.http())
      .post("/orders")
      .set(auth(world.tokens.cashierA))
      .send({ orderType: "takeaway", source: "callcenter", branchId: world.branchA, items: [{ variantId: world.variantId, quantity: 1 }], paymentMethodId: world.cashMethodId });
    expect(res.status).toBe(403);
    const stored = await world.db.select({ id: orders.id }).from(orders).where(and(eq(orders.source, "callcenter"), eq(orders.created_by, world.userIds.cashierA)));
    expect(stored).toHaveLength(0);
  });
});
