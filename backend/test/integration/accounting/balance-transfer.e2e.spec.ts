import "reflect-metadata";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { AppModule } from "../../../src/app.module";
import { DATABASE } from "../../../src/shared/database/database.module";
import type { Database } from "../../../src/shared/database/database.token";
import { accounts, companyPostingAccounts, journalEntries, journalEntryLines } from "../../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { users } from "../../../src/contexts/identity-access/infrastructure/persistence/identity-access.tables";
import { truncate } from "../helpers/db";

const SATAMONI = "00000000-0000-4000-8000-00000000c001";

// أداة نقل الأرصدة: الحسابات القديمة (1100/3300) بتتقفل على صفر وأرصدتها بتتنقل للشجرة الجديدة،
// وربط الترحيل التلقائي بيتحوّل، والحسابات القديمة بتتوقف.
describe("Accounting - نقل الأرصدة من الدليل القديم للشجرة الجديدة", () => {
  let app: INestApplication;
  let token: string;
  let db: Database;
  let legacyCashId: string;
  let openingId: string;
  let mappingSnapshot: (typeof companyPostingAccounts.$inferSelect)[];

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const idOf = async (code: string) =>
    (await db.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.company_id, SATAMONI), eq(accounts.code, code))))[0].id;
  const balance = async (accountId: string) => {
    const rows = await db
      .select({ debit: journalEntryLines.debit, credit: journalEntryLines.credit })
      .from(journalEntryLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journal_entry_id))
      .where(and(eq(journalEntryLines.account_id, accountId), inArray(journalEntries.status, ["POSTED", "REVERSED"])));
    return rows.reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0);
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    db = app.get<Database>(DATABASE);
    mappingSnapshot = await db.select().from(companyPostingAccounts).where(eq(companyPostingAccounts.company_id, SATAMONI));

    const { UserRepository } = await import("../../../src/contexts/identity-access/infrastructure/persistence/user.repository");
    const { User } = await import("../../../src/contexts/identity-access/domain/user.aggregate");
    const { BcryptPasswordHasher } = await import("../../../src/contexts/identity-access/infrastructure/security/bcrypt-password-hasher");
    const admin = User.register({ name: "أدمن-نقل-أرصدة", email: "admin-balance-transfer@jest.test", passwordHash: await new BcryptPasswordHasher().hash("12345678"), roles: ["admin"] });
    await new UserRepository(db).save(admin);
    token = (await request(app.getHttpServer()).post("/auth/login").send({ email: "admin-balance-transfer@jest.test", password: "12345678" })).body.token;

    const cash = await request(app.getHttpServer()).post("/accounting/accounts").set(auth()).send({ code: "1100", name: "الكاش (قديم)", accountType: "ASSET", companyId: SATAMONI });
    expect(cash.status).toBe(201);
    legacyCashId = cash.body.id;
    openingId = await idOf("3300");

    const entry = await request(app.getHttpServer()).post("/accounting/journal-entries").set(auth()).send({
      companyId: SATAMONI,
      entryDate: "2021-01-01",
      lines: [
        { accountId: legacyCashId, debit: 1000, credit: 0 },
        { accountId: openingId, debit: 0, credit: 1000 },
      ],
    });
    expect(entry.status).toBe(201);
    expect((await request(app.getHttpServer()).post(`/accounting/journal-entries/${entry.body.id}/post`).set(auth())).status).toBe(201);
  });

  afterAll(async () => {
    await truncate(db, journalEntryLines, journalEntries);
    await db.delete(companyPostingAccounts).where(eq(companyPostingAccounts.company_id, SATAMONI));
    if (mappingSnapshot.length) await db.insert(companyPostingAccounts).values(mappingSnapshot);
    await db.update(accounts).set({ is_active: true }).where(eq(accounts.id, openingId));
    await db.delete(accounts).where(eq(accounts.id, legacyCashId));
    await db.delete(users).where(eq(users.email, "admin-balance-transfer@jest.test"));
    await app.close();
  });

  test("المعاينة بتطلع أرصدة الحسابات القديمة ومقترح الحساب الجديد", async () => {
    const res = await request(app.getHttpServer()).get(`/accounting/balance-transfer/preview?companyId=${SATAMONI}&asOf=2021-01-31`).set(auth());
    expect(res.status).toBe(200);
    const cashRow = res.body.rows.find((r: { fromAccountId: string }) => r.fromAccountId === legacyCashId);
    const openingRow = res.body.rows.find((r: { fromAccountId: string }) => r.fromAccountId === openingId);
    expect(cashRow.netDebit).toBe(1000);
    expect(openingRow.netDebit).toBe(-1000);
    expect(openingRow.suggestedCode).toBe("3.5");
  });

  test("حساب جديد من نوع مختلف مرفوض", async () => {
    const res = await request(app.getHttpServer()).post("/accounting/balance-transfer").set(auth()).send({
      companyId: SATAMONI,
      entryDate: "2021-01-31",
      mappings: [{ fromAccountId: legacyCashId, toAccountId: await idOf("3.5") }],
    });
    expect(res.status).toBe(400);
  });

  test("التنفيذ بينقل الأرصدة ويحوّل الربط ويوقف الحسابات القديمة", async () => {
    const newCashId = await idOf("1.1.1.1.01");
    const newOpeningId = await idOf("3.5");
    const res = await request(app.getHttpServer()).post("/accounting/balance-transfer").set(auth()).send({
      companyId: SATAMONI,
      entryDate: "2021-01-31",
      mappings: [
        { fromAccountId: legacyCashId, toAccountId: newCashId },
        { fromAccountId: openingId, toAccountId: newOpeningId },
      ],
      switchPostingRoles: true,
      deactivateLegacy: true,
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ entries: 1, linesMoved: 2, rolesSwitched: true });

    expect(await balance(legacyCashId)).toBe(0);
    expect(await balance(openingId)).toBe(0);
    expect(await balance(newCashId)).toBe(1000);
    expect(await balance(newOpeningId)).toBe(-1000);

    const [legacy] = await db.select({ active: accounts.is_active }).from(accounts).where(eq(accounts.id, legacyCashId));
    expect(legacy.active).toBe(false);
    const [mapping] = await db
      .select({ accountId: companyPostingAccounts.account_id })
      .from(companyPostingAccounts)
      .where(and(eq(companyPostingAccounts.company_id, SATAMONI), eq(companyPostingAccounts.role, "opening_balance_equity")));
    expect(mapping.accountId).toBe(newOpeningId);

    const again = await request(app.getHttpServer()).get(`/accounting/balance-transfer/preview?companyId=${SATAMONI}&asOf=2021-01-31`).set(auth());
    expect(again.body.rows).toHaveLength(0);
  });
});
