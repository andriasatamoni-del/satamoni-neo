import "reflect-metadata";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../../../src/app.module";
import { DATABASE } from "../../../src/shared/database/database.module";
import type { Database } from "../../../src/shared/database/database.token";
import { eq, inArray } from "drizzle-orm";
import { accounts, journalEntries, journalEntryLines } from "../../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { branches } from "../../../src/contexts/branches/infrastructure/persistence/branches.tables";
import { menuItemVariants, menuItems } from "../../../src/contexts/catalog/infrastructure/persistence/catalog.tables";
import { users } from "../../../src/contexts/identity-access/infrastructure/persistence/identity-access.tables";
import { orderItems, orders } from "../../../src/contexts/orders/infrastructure/persistence/orders.tables";
import { printJobs } from "../../../src/contexts/printing/infrastructure/persistence/printing.tables";
import { truncate } from "../helpers/db";
import { companyPostingAccounts } from "../../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { payments, paymentMethods } from "../../../src/contexts/payment-control/infrastructure/persistence/payment-control.tables";

describe("Orders -> EventBus -> Accounting (قيد بيع تلقائي)", () => {
  let app: INestApplication;
  let adminToken: string;
  let branchId: string;
  let variantId: string;
  let cashAccountId: string;
  let salesAccountId: string;
  const extraAccountIds: string[] = [];
  let instapayMethodId: string | null = null;
  // الاختبار بيغيّر ربط الأدوار في الشركة؛ بنرجّعه زي ما كان عشان باقي الاختبارات.
  let mappingSnapshot: (typeof companyPostingAccounts.$inferSelect)[] = [];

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
    const { MenuItemRepository } = await import("../../../src/contexts/catalog/infrastructure/persistence/menu-item.repository");
    const { MenuItem } = await import("../../../src/contexts/catalog/domain/menu-item.aggregate");
    const { AccountRepository } = await import("../../../src/contexts/accounting/infrastructure/persistence/account.repository");
    const { Account } = await import("../../../src/contexts/accounting/domain/account.aggregate");

    const userRepo = new UserRepository(app.get<Database>(DATABASE));
    const hasher = new BcryptPasswordHasher();
    const admin = User.register({
      name: "أدمن-محاسبة", email: "admin-accounting-e2e@jest.test", passwordHash: await hasher.hash("12345678"), roles: ["admin"],
    });
    await userRepo.save(admin);
    const loginRes = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: "admin-accounting-e2e@jest.test", password: "12345678" });
    adminToken = loginRes.body.token;

    const branchRepo = new BranchRepository(app.get<Database>(DATABASE));
    const branch = Branch.register({ name: "فرع محاسبة-جست" });
    await branchRepo.save(branch);
    branchId = branch.id;

    const menuItemRepo = new MenuItemRepository(app.get<Database>(DATABASE));
    const item = MenuItem.register({ name: "ساندوتش-محاسبة-جست" });
    const variant = item.addVariant({ label: "عادي", price: 75, talabatPrice: 75 });
    await menuItemRepo.save(item);
    variantId = variant.id;

    const accountRepo = new AccountRepository(app.get<Database>(DATABASE));
    const cash = Account.register({ code: "1100", name: "الكاش", accountType: "ASSET", isSystemAccount: true });
    const sales = Account.register({ code: "4100", name: "مبيعات الطعام", accountType: "REVENUE", isSystemAccount: true });
    await accountRepo.save(cash);
    await accountRepo.save(sales);
    cashAccountId = cash.id;
    salesAccountId = sales.id;
  });

  afterAll(async () => {
    const db = app.get<Database>(DATABASE);
    await truncate(db, journalEntryLines, journalEntries);
    if (extraAccountIds.length) await db.delete(companyPostingAccounts).where(inArray(companyPostingAccounts.account_id, extraAccountIds));
    for (const row of mappingSnapshot) await db.insert(companyPostingAccounts).values(row).onConflictDoNothing();
    await db.delete(accounts).where(inArray(accounts.id, [...extraAccountIds, cashAccountId, salesAccountId]));
    await db.delete(printJobs);
    await db.delete(payments);
    await db.delete(orderItems);
    await db.delete(orders);
    if (instapayMethodId) await db.delete(paymentMethods).where(eq(paymentMethods.id, instapayMethodId));
    await db.delete(menuItemVariants);
    await db.delete(menuItems);
    await db.delete(branches).where(eq(branches.id, branchId));
    await db.delete(users).where(eq(users.email, "admin-accounting-e2e@jest.test"));
    await app.close();
  });

  test("POST /orders بينشر حدث بيترحّل قيد بيع POSTED متزن تلقائي على الكاش/المبيعات", async () => {
    const res = await request(app.getHttpServer())
      .post("/orders")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ branchId, orderType: "takeaway", items: [{ variantId, quantity: 3 }] });
    expect(res.status).toBe(201);
    expect(res.body.total).toBe(225);

    const entries = await request(app.getHttpServer())
      .get(`/accounting/journal-entries?sourceType=order_sale`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(entries.status).toBe(200);
    const posted = entries.body.find((e: { sourceId: string }) => e.sourceId === res.body.id);
    expect(posted).toBeTruthy();
    expect(posted.status).toBe("POSTED");
    expect(posted.lines).toHaveLength(2);
    const cashLine = posted.lines.find((l: { accountId: string }) => l.accountId === cashAccountId);
    // الاستلام من الفرع بيروح لحساب مبيعات الاستلام لو متربط، وإلا لإيراد المبيعات العام
    const salesLine = posted.lines.find((l: { accountId: string }) => l.accountId !== cashAccountId);
    expect(Number(cashLine.debit)).toBe(225);
    expect(Number(cashLine.credit)).toBe(0);
    expect(Number(salesLine.debit)).toBe(0);
    expect(Number(salesLine.credit)).toBe(225);
  });

  test("قيد البيع بيتوزّع: إنستاباي مدين، خصم مدين، مبيعات الاستلام من الفرع دائن", async () => {
    const auth = { Authorization: `Bearer ${adminToken}` };
    const db = app.get<Database>(DATABASE);
    const { PaymentMethodRepository } = await import("../../../src/contexts/payment-control/infrastructure/persistence/payment-method.repository");
    const { PaymentMethod } = await import("../../../src/contexts/payment-control/domain/payment-method.aggregate");
    const method = PaymentMethod.register({ name: "إنستاباي-جست", kind: "card_or_wallet", settlementChannel: "instapay" });
    await new PaymentMethodRepository(db).save(method);
    instapayMethodId = method.id;

    const [cashRow] = await db.select({ companyId: accounts.company_id }).from(accounts).where(eq(accounts.id, cashAccountId));
    const companyId = cashRow.companyId as string;
    mappingSnapshot = await db.select().from(companyPostingAccounts).where(eq(companyPostingAccounts.company_id, companyId));
    async function mapRole(role: string, code: string, name: string, accountType: string): Promise<string> {
      const created = await request(app.getHttpServer()).post("/accounting/accounts").set(auth).send({ code, name, accountType, companyId });
      expect(created.status).toBe(201);
      extraAccountIds.push(created.body.id);
      const mapped = await request(app.getHttpServer()).put("/accounting/posting-accounts").set(auth).send({ companyId, role, accountId: created.body.id });
      expect(mapped.status).toBe(200);
      return created.body.id;
    }
    const instapayId = await mapRole("instapay", "1.1.3.1.01-جست", "إنستاباي-جست", "ASSET");
    const takeawayId = await mapRole("takeaway_sales", "4.1.2-جست", "مبيعات استلام-جست", "REVENUE");
    const discountsId = await mapRole("sales_discounts", "4.3.1-جست", "خصومات-جست", "REVENUE");

    const res = await request(app.getHttpServer()).post("/orders").set(auth)
      .send({ branchId, orderType: "takeaway", paymentMethodId: method.id, discount: 25, items: [{ variantId, quantity: 3 }] });
    expect(res.status).toBe(201);
    expect(res.body.total).toBe(200);

    const entries = await request(app.getHttpServer()).get(`/accounting/journal-entries?sourceType=order_sale`).set(auth);
    const posted = entries.body.find((e: { sourceId: string }) => e.sourceId === res.body.id);
    const line = (id: string) => posted.lines.find((l: { accountId: string }) => l.accountId === id);
    expect(posted.lines).toHaveLength(3);
    expect(Number(line(instapayId).debit)).toBe(200);
    expect(Number(line(discountsId).debit)).toBe(25);
    expect(Number(line(takeawayId).credit)).toBe(225);
    expect(line(cashAccountId)).toBeUndefined();

    // مطابقة المحفظة: تحصيل الطلب على إنستاباي ظاهر في البرنامج ومترحّل على نفس الحساب (من غير فرق)
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
    const rec = await request(app.getHttpServer()).get(`/accounting/wallet-reconciliation?companyId=${companyId}&channel=instapay&from=${today}&to=${today}`).set(auth);
    expect(rec.status).toBe(200);
    expect(rec.body.account.id).toBe(instapayId);
    expect(rec.body.system).toEqual({ count: 1, total: 200, unmatchedCount: 1, unmatchedTotal: 200 });
    expect(rec.body.ledger.salesDebits).toBe(200);
    expect(rec.body.postingGap).toBe(0);
    expect(rec.body.statementGap).toBe(200);
  });
});
