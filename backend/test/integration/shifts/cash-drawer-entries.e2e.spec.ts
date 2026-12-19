import "reflect-metadata";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../../../src/app.module";
import { DATABASE } from "../../../src/shared/database/database.module";
import { eq, inArray } from "drizzle-orm";
import { accounts, journalEntries, journalEntryLines } from "../../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { branches } from "../../../src/contexts/branches/infrastructure/persistence/branches.tables";
import { users } from "../../../src/contexts/identity-access/infrastructure/persistence/identity-access.tables";
import { cashDrawerEntries, cashierShifts } from "../../../src/contexts/shifts/infrastructure/persistence/shifts.tables";
import { branchStockBalances, inventoryItems, stockMovements } from "../../../src/contexts/inventory/infrastructure/persistence/inventory.tables";
import { truncate } from "../helpers/db";
import type { Database } from "../../../src/shared/database/database.token";

// e2e حقيقي: مصروف/مشترى نقدي بيتسجل من درج شيفت شغال -> بيتخصم من الكاش المتوقع (preview وقفل الشيفت
// كمان) -> وبيترحّل قيد محاسبي تلقائي عبر event bus (CashDrawerEntryRegistered -> Accounting)، نفس
// نمط order-sale-posting.e2e.spec.ts بالظبط
describe("Shifts: مصروفات ومشتريات درج الكاشير", () => {
  let app: INestApplication;
  let adminToken: string;
  let cashierToken: string;
  let branchId: string;
  let cashAccountId: string;
  let expenseAccountId: string;
  let inventoryAccountId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    const { UserRepository } = await import("../../../src/contexts/identity-access/infrastructure/persistence/user.repository");
    const { User } = await import("../../../src/contexts/identity-access/domain/user.aggregate");
    const { BcryptPasswordHasher } = await import("../../../src/contexts/identity-access/infrastructure/security/bcrypt-password-hasher");
    const { BranchRepository } = await import("../../../src/contexts/branches/infrastructure/persistence/branch.repository");
    const { Branch } = await import("../../../src/contexts/branches/domain/branch.aggregate");
    const { AccountRepository } = await import("../../../src/contexts/accounting/infrastructure/persistence/account.repository");
    const { Account } = await import("../../../src/contexts/accounting/domain/account.aggregate");

    const userRepo = new UserRepository(app.get<Database>(DATABASE));
    const hasher = new BcryptPasswordHasher();
    const admin = User.register({
      name: "أدمن-درج-جست", email: "admin-cash-drawer-e2e@jest.test", passwordHash: await hasher.hash("12345678"), roles: ["admin"],
    });
    await userRepo.save(admin);
    const loginRes = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: "admin-cash-drawer-e2e@jest.test", password: "12345678" });
    adminToken = loginRes.body.token;

    const branchRepo = new BranchRepository(app.get<Database>(DATABASE));
    const branch = Branch.register({ name: "فرع درج-جست" });
    await branchRepo.save(branch);
    branchId = branch.id;

    const cashier = User.register({
      name: "كاشير-درج-جست", email: "cashier-cash-drawer-e2e@jest.test", passwordHash: await hasher.hash("12345678"), roles: ["cashier"], branchId,
    });
    await userRepo.save(cashier);
    cashierToken = (await request(app.getHttpServer()).post("/auth/login").send({ email: "cashier-cash-drawer-e2e@jest.test", password: "12345678" })).body.token;

    const accountRepo = new AccountRepository(app.get<Database>(DATABASE));
    const cash = Account.register({ code: "1100", name: "الكاش", accountType: "ASSET", isSystemAccount: true });
    const expense = Account.register({ code: "6900", name: "مصروفات تشغيلية", accountType: "EXPENSE", isSystemAccount: true });
    const inventory = Account.register({ code: "1400", name: "المخزون", accountType: "ASSET", isSystemAccount: true });
    await accountRepo.save(cash);
    await accountRepo.save(expense);
    await accountRepo.save(inventory);
    cashAccountId = cash.id;
    expenseAccountId = expense.id;
    inventoryAccountId = inventory.id;
  });

  afterAll(async () => {
    const db = app.get<Database>(DATABASE);
    await truncate(db, journalEntryLines, journalEntries);
    await db.delete(stockMovements).where(eq(stockMovements.branch_id, branchId));
    await db.delete(branchStockBalances).where(eq(branchStockBalances.branch_id, branchId));
    await db.delete(inventoryItems).where(eq(inventoryItems.name, "طماطم-درج-جست"));
    await db.delete(accounts).where(inArray(accounts.id, [cashAccountId, expenseAccountId, inventoryAccountId]));
    await db.delete(cashDrawerEntries).where(eq(cashDrawerEntries.branch_id, branchId));
    await db.delete(cashierShifts).where(eq(cashierShifts.branch_id, branchId));
    await db.delete(branches).where(eq(branches.id, branchId));
    await db.delete(users).where(inArray(users.email, ["admin-cash-drawer-e2e@jest.test", "cashier-cash-drawer-e2e@jest.test"]));
    await app.close();
  });

  const approve = (shiftId: string, entryId: string, token = adminToken) =>
    request(app.getHttpServer()).post(`/shifts/${shiftId}/cash-drawer-entries/${entryId}/approve`).set("Authorization", `Bearer ${token}`);
  const journalFor = async (sourceId: string) => {
    const res = await request(app.getHttpServer())
      .get(`/accounting/journal-entries?sourceType=cash_drawer_entry`)
      .set("Authorization", `Bearer ${adminToken}`);
    return res.body.find((e: { sourceId: string }) => e.sourceId === sourceId);
  };

  test("المصروفات والمشتريات (مسودة) بتتخصم من الكاش المتوقع، وبتترحّل محاسبيًا بعد اعتماد المحاسب", async () => {
    const openRes = await request(app.getHttpServer())
      .post("/shifts/open")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ branchId, openingCash: 500 });
    expect(openRes.status).toBe(201);
    const shiftId = openRes.body.id;

    const expenseRes = await request(app.getHttpServer())
      .post(`/shifts/${shiftId}/cash-drawer-entries`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ entryType: "EXPENSE", amount: 50, label: "فاتورة كهرباء" });
    expect(expenseRes.status).toBe(201);
    expect(expenseRes.body.entryType).toBe("EXPENSE");
    expect(expenseRes.body.status).toBe("draft");

    const purchaseRes = await request(app.getHttpServer())
      .post(`/shifts/${shiftId}/cash-drawer-entries`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ entryType: "PURCHASE", amount: 120, label: "خضار من السوق" });
    expect(purchaseRes.status).toBe(201);

    const listRes = await request(app.getHttpServer())
      .get(`/shifts/${shiftId}/cash-drawer-entries`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body).toHaveLength(2);

    const previewRes = await request(app.getHttpServer())
      .get(`/shifts/${shiftId}/preview`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(previewRes.status).toBe(200);
    // متوقع = 500 (افتتاحي) + 0 (مبيعات كاش) - 50 (مصروف) - 120 (مشترى) = 330
    expect(previewRes.body.expectedCash).toBe(330);
    expect(previewRes.body.cashExpensesTotal).toBe(50);
    expect(previewRes.body.cashPurchasesTotal).toBe(120);

    const closeRes = await request(app.getHttpServer())
      .post(`/shifts/${shiftId}/close`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ actualCash: 330 });
    expect(closeRes.status).toBe(201);
    expect(closeRes.body.status).toBe("CLOSED");
    expect(closeRes.body.cashVariance).toBe(0);
    expect(closeRes.body.cashExpensesTotal).toBe(50);
    expect(closeRes.body.cashPurchasesTotal).toBe(120);

    // لسه مسودات: مفيش قيد لحد ما المحاسب يعتمد (والاعتماد ينفع بعد قفل الشيفت)
    expect(await journalFor(expenseRes.body.id)).toBeUndefined();
    expect(await journalFor(purchaseRes.body.id)).toBeUndefined();
    const approvedExpense = await approve(shiftId, expenseRes.body.id);
    expect(approvedExpense.status).toBe(201);
    expect(approvedExpense.body.status).toBe("approved");
    expect((await approve(shiftId, purchaseRes.body.id)).status).toBe(201);
    expect((await approve(shiftId, purchaseRes.body.id)).status).toBe(409);

    const journalRes = await request(app.getHttpServer())
      .get(`/accounting/journal-entries?sourceType=cash_drawer_entry`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(journalRes.status).toBe(200);

    const expenseEntry = journalRes.body.find((e: { sourceId: string }) => e.sourceId === expenseRes.body.id);
    expect(expenseEntry).toBeTruthy();
    expect(expenseEntry.status).toBe("POSTED");
    const expenseCashLine = expenseEntry.lines.find((l: { accountId: string }) => l.accountId === cashAccountId);
    const expenseDebitLine = expenseEntry.lines.find((l: { accountId: string }) => l.accountId === expenseAccountId);
    expect(Number(expenseCashLine.credit)).toBe(50);
    expect(Number(expenseDebitLine.debit)).toBe(50);

    const purchaseEntry = journalRes.body.find((e: { sourceId: string }) => e.sourceId === purchaseRes.body.id);
    expect(purchaseEntry).toBeTruthy();
    const purchaseCashLine = purchaseEntry.lines.find((l: { accountId: string }) => l.accountId === cashAccountId);
    const purchaseDebitLine = purchaseEntry.lines.find((l: { accountId: string }) => l.accountId === inventoryAccountId);
    expect(Number(purchaseCashLine.credit)).toBe(120);
    expect(Number(purchaseDebitLine.debit)).toBe(120);
  });

  test("تسجيل مصروف على شيفت مقفول بيرمي خطأ", async () => {
    const openRes = await request(app.getHttpServer())
      .post("/shifts/open")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ branchId, openingCash: 200 });
    const shiftId = openRes.body.id;
    await request(app.getHttpServer())
      .post(`/shifts/${shiftId}/close`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ actualCash: 200 });

    const res = await request(app.getHttpServer())
      .post(`/shifts/${shiftId}/cash-drawer-entries`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ entryType: "EXPENSE", amount: 10, label: "أي حاجة" });
    expect(res.status).toBe(409);
  });

  test("مشترى كفاتورة ببنود: الإجمالي من البنود، والصنف المخزني بيدخل المخزن", async () => {
    const { InventoryItemRepository } = await import("../../../src/contexts/inventory/infrastructure/persistence/inventory-item.repository");
    const { InventoryItem } = await import("../../../src/contexts/inventory/domain/inventory-item.aggregate");
    const db = app.get<Database>(DATABASE);
    const tomato = InventoryItem.register({ name: "طماطم-درج-جست", unit: "كجم", unitCost: 15, itemType: "raw" });
    await new InventoryItemRepository(db).save(tomato);

    const itemsRes = await request(app.getHttpServer()).get("/shifts/purchasable-items").set("Authorization", `Bearer ${adminToken}`);
    expect(itemsRes.status).toBe(200);
    expect(itemsRes.body).toEqual(expect.arrayContaining([expect.objectContaining({ id: tomato.id, unit: "كجم" })]));

    const openRes = await request(app.getHttpServer()).post("/shifts/open").set("Authorization", `Bearer ${adminToken}`).send({ branchId, openingCash: 500 });
    const shiftId = openRes.body.id;

    const res = await request(app.getHttpServer())
      .post(`/shifts/${shiftId}/cash-drawer-entries`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        entryType: "PURCHASE",
        vendorName: "سوق العبور",
        invoiceNumber: "A-17",
        items: [
          { description: "طماطم", inventoryItemId: tomato.id, quantity: 2.5, unitPrice: 20 },
          { description: "أكياس", unit: "كيس", quantity: 3, unitPrice: 5 },
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body.amount).toBe(65);
    expect(res.body.label).toBe("طماطم، أكياس");
    expect(res.body.vendorName).toBe("سوق العبور");
    expect(res.body.lines).toEqual([
      expect.objectContaining({ description: "طماطم", inventoryItemId: tomato.id, unit: "كجم", quantity: 2.5, unitPrice: 20, lineTotal: 50 }),
      expect.objectContaining({ description: "أكياس", inventoryItemId: null, unit: "كيس", quantity: 3, unitPrice: 5, lineTotal: 15 }),
    ]);

    // المخزن مايتحركش غير بعد اعتماد المحاسب
    expect(await db.select().from(stockMovements).where(eq(stockMovements.reference_id, res.body.id))).toHaveLength(0);
    expect((await approve(shiftId, res.body.id)).status).toBe(201);
    const movements = await db.select().from(stockMovements).where(eq(stockMovements.reference_id, res.body.id));
    expect(movements).toHaveLength(1);
    expect(Number(movements[0].quantity_delta)).toBe(2.5);

    const previewRes = await request(app.getHttpServer()).get(`/shifts/${shiftId}/preview`).set("Authorization", `Bearer ${adminToken}`);
    expect(previewRes.body.cashPurchasesTotal).toBe(65);

    const bad = await request(app.getHttpServer())
      .post(`/shifts/${shiftId}/cash-drawer-entries`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ entryType: "EXPENSE", items: [{ description: "", quantity: 1, unitPrice: 5 }] });
    expect(bad.status).toBe(400);

    await request(app.getHttpServer()).post(`/shifts/${shiftId}/close`).set("Authorization", `Bearer ${adminToken}`).send({ actualCash: 435 });
  });

  test("الكاشير يعدّل ويمسح المسودة طول ما الشيفت مفتوح، ومايقدرش يعتمد؛ بعد الاعتماد أو التقفيل ممنوع التعديل", async () => {
    const server = app.getHttpServer();
    const auth = { Authorization: `Bearer ${cashierToken}` };
    const openRes = await request(server).post("/shifts/open").set(auth).send({ openingCash: 300 });
    expect(openRes.status).toBe(201);
    const shiftId = openRes.body.id;

    const draft = await request(server).post(`/shifts/${shiftId}/cash-drawer-entries`).set(auth).send({ entryType: "EXPENSE", amount: 40, label: "مواصلات" });
    expect(draft.status).toBe(201);
    const edited = await request(server)
      .patch(`/shifts/${shiftId}/cash-drawer-entries/${draft.body.id}`)
      .set(auth)
      .send({ entryType: "PURCHASE", amount: 70, label: "عيش" });
    expect(edited.status).toBe(200);
    expect(edited.body).toEqual(expect.objectContaining({ entryType: "PURCHASE", amount: 70, label: "عيش", status: "draft" }));

    const toDelete = await request(server).post(`/shifts/${shiftId}/cash-drawer-entries`).set(auth).send({ entryType: "EXPENSE", amount: 15, label: "غلط" });
    expect((await request(server).delete(`/shifts/${shiftId}/cash-drawer-entries/${toDelete.body.id}`).set(auth)).status).toBe(204);

    const preview = await request(server).get(`/shifts/${shiftId}/preview`).set(auth);
    expect(preview.body.expectedCash).toBe(230);

    // الكاشير مايعتمدش
    expect((await approve(shiftId, draft.body.id, cashierToken)).status).toBe(403);
    expect(await journalFor(draft.body.id)).toBeUndefined();

    const another = await request(server).post(`/shifts/${shiftId}/cash-drawer-entries`).set(auth).send({ entryType: "EXPENSE", amount: 10, label: "شاي" });
    expect((await approve(shiftId, another.body.id)).status).toBe(201);
    // بعد الاعتماد: لا تعديل ولا مسح
    expect((await request(server).patch(`/shifts/${shiftId}/cash-drawer-entries/${another.body.id}`).set(auth).send({ entryType: "EXPENSE", amount: 99, label: "x" })).status).toBe(409);
    expect((await request(server).delete(`/shifts/${shiftId}/cash-drawer-entries/${another.body.id}`).set(auth)).status).toBe(409);

    expect((await request(server).post(`/shifts/${shiftId}/close`).set(auth).send({ actualCash: 220 })).status).toBe(201);
    // بعد قفل الشيفت: المسودة متتعدّلش من الكاشير، بس المحاسب لسه يقدر يعتمدها
    expect((await request(server).patch(`/shifts/${shiftId}/cash-drawer-entries/${draft.body.id}`).set(auth).send({ entryType: "EXPENSE", amount: 5, label: "x" })).status).toBe(409);
    expect((await request(server).delete(`/shifts/${shiftId}/cash-drawer-entries/${draft.body.id}`).set(auth)).status).toBe(409);
    expect((await approve(shiftId, draft.body.id)).status).toBe(201);
    expect(Number((await journalFor(draft.body.id))?.lines.find((l: { accountId: string }) => l.accountId === cashAccountId)?.credit)).toBe(70);
  });
});
