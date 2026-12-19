import "reflect-metadata";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../../../src/app.module";
import { DATABASE } from "../../../src/shared/database/database.module";
import { accounts, companyPostingAccounts, journalEntries, journalEntryLines } from "../../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { branches } from "../../../src/contexts/branches/infrastructure/persistence/branches.tables";
import { users } from "../../../src/contexts/identity-access/infrastructure/persistence/identity-access.tables";
import { truncate } from "../helpers/db";
import { and, eq, inArray, isNull, like, or } from "drizzle-orm";
import { bankAccounts, banks, treasuries } from "../../../src/contexts/treasury/infrastructure/persistence/treasury.tables";
import type { Database } from "../../../src/shared/database/database.token";

describe("Treasury - /treasuries و /banks (e2e ضد تطبيق حقيقي كامل)", () => {
  let app: INestApplication;
  let adminToken: string;
  let branchId: string;
  let mainTreasuryId: string;
  let bankId: string;
  let bankTreasuryId: string;
  let bankAccountId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    const { UserRepository } = await import(
      "../../../src/contexts/identity-access/infrastructure/persistence/user.repository"
    );
    const { User } = await import("../../../src/contexts/identity-access/domain/user.aggregate");
    const { BcryptPasswordHasher } = await import(
      "../../../src/contexts/identity-access/infrastructure/security/bcrypt-password-hasher"
    );
    const userRepo = new UserRepository(app.get<Database>(DATABASE));
    const hasher = new BcryptPasswordHasher();
    const admin = User.register({
      name: "أدمن-خزائن-جست", email: "admin-treasury@jest.test", passwordHash: await hasher.hash("12345678"), roles: ["admin"],
    });
    await userRepo.save(admin);
    const loginRes = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: "admin-treasury@jest.test", password: "12345678" });
    adminToken = loginRes.body.token;
  });

  afterAll(async () => {
    const database = app.get<Database>(DATABASE);
    if (bankAccountId) await database.delete(bankAccounts).where(eq(bankAccounts.id, bankAccountId));
    if (bankId) await database.delete(banks).where(eq(banks.id, bankId));
    // قيود POSTED مش قابلة للحذف بـDELETE عادي (trigger المناعة) - TRUNCATE بس بيتخطى الـtriggers
    // دي، نفس اتفاقية باقي تستات المحاسبة بالظبط (order-sale-posting/payroll-approval-posting)
    await truncate(database, journalEntryLines, journalEntries);
    if (branchId) await database.delete(companyPostingAccounts).where(eq(companyPostingAccounts.branch_id, branchId));
    await database.delete(treasuries).where(or(eq(treasuries.branch_id, branchId), isNull(treasuries.branch_id)));
    if (bankTreasuryId) await database.delete(accounts).where(like(accounts.code, "BANK-%"));
    await database.delete(accounts).where(like(accounts.code, "TRSY-%"));
    await database.delete(branches).where(eq(branches.id, branchId));
    await database.delete(users).where(eq(users.email, "admin-treasury@jest.test"));
    await app.close();
  });

  test("POST /branches بيعمل خزينة رئيسية MAIN تلقائيًا للفرع الجديد", async () => {
    const branchRes = await request(app.getHttpServer())
      .post("/branches")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "فرع خزائن-جست" });
    expect(branchRes.status).toBe(201);
    branchId = branchRes.body.id;

    const res = await request(app.getHttpServer())
      .get(`/treasuries?branchId=${branchId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].kind).toBe("MAIN");
    expect(res.body[0].balance).toBe(0);
    mainTreasuryId = res.body[0].id;
  });

  test("خزينة الفرع الرئيسية بتبقى نقدية الفرع: دور النقدية للفرع مربوط بحسابها، وحسابها تحت النقدية في الشجرة", async () => {
    const database = app.get<Database>(DATABASE);
    const [treasury] = await database.select({ accountId: treasuries.account_id }).from(treasuries).where(eq(treasuries.id, mainTreasuryId));
    const [mapping] = await database
      .select({ accountId: companyPostingAccounts.account_id })
      .from(companyPostingAccounts)
      .where(and(eq(companyPostingAccounts.role, "cash"), eq(companyPostingAccounts.branch_id, branchId)));
    expect(mapping?.accountId).toBe(treasury.accountId);
    const [account] = await database.select({ parent: accounts.parent_account_id }).from(accounts).where(eq(accounts.id, treasury.accountId));
    expect(account.parent).not.toBeNull();
  });

  test("POST /treasuries تاني على نفس الفرع بـkind MAIN -> 400 (خزينة رئيسية واحدة بس)", async () => {
    const res = await request(app.getHttpServer())
      .post("/treasuries")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "خزينة تكرار", branchId });
    expect(res.status).toBe(400);
  });

  test("POST /banks و /banks/accounts - بيعمل خزينة بنك (BANK) برصيد صفر", async () => {
    const bankRes = await request(app.getHttpServer())
      .post("/banks")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "بنك تجريبي-جست" });
    expect(bankRes.status).toBe(201);
    bankId = bankRes.body.id;

    const accountRes = await request(app.getHttpServer())
      .post("/banks/accounts")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ bankId, name: "حساب تجريبي-جست", accountNumber: "123456", iban: "EG000000000000000000" });
    expect(accountRes.status).toBe(201);
    bankAccountId = accountRes.body.id;
    bankTreasuryId = accountRes.body.treasuryId;

    const listRes = await request(app.getHttpServer())
      .get("/banks/accounts")
      .set("Authorization", `Bearer ${adminToken}`);
    const created = listRes.body.find((b: { id: string }) => b.id === bankAccountId);
    expect(created).toMatchObject({ bankName: "بنك تجريبي-جست", accountNumber: "123456", balance: 0 });
  });

  test("POST /treasuries/:id/transfer - بيحوّل من الخزينة الرئيسية للبنك وبيحدّث الرصيدين", async () => {
    const res = await request(app.getHttpServer())
      .post(`/treasuries/${mainTreasuryId}/transfer`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ toTreasuryId: bankTreasuryId, amount: 500, notes: "إيداع بنكي" });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("POSTED");

    const treasuriesRes = await request(app.getHttpServer())
      .get(`/treasuries?branchId=${branchId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    const main = treasuriesRes.body.find((t: { id: string }) => t.id === mainTreasuryId);
    const bank = treasuriesRes.body.find((t: { id: string }) => t.id === bankTreasuryId);
    expect(main.balance).toBe(-500);
    expect(bank.balance).toBe(500);
  });

  test("تحويل خزينة لنفسها -> 400", async () => {
    const res = await request(app.getHttpServer())
      .post(`/treasuries/${mainTreasuryId}/transfer`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ toTreasuryId: mainTreasuryId, amount: 100 });
    expect(res.status).toBe(400);
  });

  test("تحويل بمبلغ صفر أو سالب -> 400 (validation)", async () => {
    const res = await request(app.getHttpServer())
      .post(`/treasuries/${mainTreasuryId}/transfer`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ toTreasuryId: bankTreasuryId, amount: 0 });
    expect(res.status).toBe(400);
  });

  test("مدير الفرع مقفول على فرعه، وكاشير معندوش treasuries.view -> 403", async () => {
    const { UserRepository } = await import(
      "../../../src/contexts/identity-access/infrastructure/persistence/user.repository"
    );
    const { User } = await import("../../../src/contexts/identity-access/domain/user.aggregate");
    const { BcryptPasswordHasher } = await import(
      "../../../src/contexts/identity-access/infrastructure/security/bcrypt-password-hasher"
    );
    const db = app.get<Database>(DATABASE);
    const userRepo = new UserRepository(app.get<Database>(DATABASE));
    const hasher = new BcryptPasswordHasher();

    const manager = User.register({
      name: "مدير فرع-خزائن-جست", email: "manager-treasury@jest.test", passwordHash: await hasher.hash("12345678"),
      roles: ["branch_manager"], branchId,
    });
    await userRepo.save(manager);
    const managerLogin = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: "manager-treasury@jest.test", password: "12345678" });
    const managerRes = await request(app.getHttpServer())
      .get("/treasuries")
      .set("Authorization", `Bearer ${managerLogin.body.token}`);
    expect(managerRes.status).toBe(200);
    expect(managerRes.body.some((t: { id: string }) => t.id === mainTreasuryId)).toBe(true);

    const managerTransfer = await request(app.getHttpServer())
      .post(`/treasuries/${mainTreasuryId}/transfer`)
      .set("Authorization", `Bearer ${managerLogin.body.token}`)
      .send({ toTreasuryId: bankTreasuryId, amount: 10 });
    expect(managerTransfer.status).toBe(403); // مالي بحت، مش متاح لمدير الفرع

    const cashier = User.register({
      name: "كاشير-خزائن-جست", email: "cashier-treasury@jest.test", passwordHash: await hasher.hash("12345678"), roles: ["cashier"],
    });
    await userRepo.save(cashier);
    const cashierLogin = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: "cashier-treasury@jest.test", password: "12345678" });
    const cashierRes = await request(app.getHttpServer())
      .get("/treasuries")
      .set("Authorization", `Bearer ${cashierLogin.body.token}`);
    expect(cashierRes.status).toBe(403);

    await db.delete(users).where(inArray(users.email, ["manager-treasury@jest.test", "cashier-treasury@jest.test"]));
  });
});
