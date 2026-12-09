import "reflect-metadata";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { AppModule } from "../../../src/app.module";
import { DATABASE } from "../../../src/shared/database/database.module";
import type { Database } from "../../../src/shared/database/database.token";
import { accounts, journalEntries, journalEntryLines } from "../../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { users } from "../../../src/contexts/identity-access/infrastructure/persistence/identity-access.tables";
import { truncate } from "../helpers/db";

const SATAMONI = "00000000-0000-4000-8000-00000000c001";

// مطابقة حساب إنستاباي: رصيد الدفتر في الفترة، وتحويل رصيد المحفظة لحساب الخزنة مع العمولة.
describe("Accounting - مطابقة محافظ إنستاباي/أورانج كاش", () => {
  let app: INestApplication;
  let token: string;
  let db: Database;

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
  const report = (q: string) => request(app.getHttpServer()).get(`/accounting/wallet-reconciliation?companyId=${SATAMONI}&${q}`).set(auth());
  const transfer = (body: Record<string, unknown>) =>
    request(app.getHttpServer()).post("/accounting/wallet-transfers").set(auth()).send({ companyId: SATAMONI, channel: "instapay", entryDate: "2021-02-20", ...body });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    db = app.get<Database>(DATABASE);

    const { UserRepository } = await import("../../../src/contexts/identity-access/infrastructure/persistence/user.repository");
    const { User } = await import("../../../src/contexts/identity-access/domain/user.aggregate");
    const { BcryptPasswordHasher } = await import("../../../src/contexts/identity-access/infrastructure/security/bcrypt-password-hasher");
    const admin = User.register({ name: "أدمن-محافظ", email: "admin-wallet-rec@jest.test", passwordHash: await new BcryptPasswordHasher().hash("12345678"), roles: ["admin"] });
    await new UserRepository(db).save(admin);
    token = (await request(app.getHttpServer()).post("/auth/login").send({ email: "admin-wallet-rec@jest.test", password: "12345678" })).body.token;

    const entry = await request(app.getHttpServer()).post("/accounting/journal-entries").set(auth()).send({
      companyId: SATAMONI,
      entryDate: "2021-02-10",
      lines: [
        { accountId: await idOf("1.1.3.1.01"), debit: 500, credit: 0 },
        { accountId: await idOf("4.1.2"), debit: 0, credit: 500 },
      ],
    });
    expect(entry.status).toBe(201);
    expect((await request(app.getHttpServer()).post(`/accounting/journal-entries/${entry.body.id}/post`).set(auth())).status).toBe(201);
  });

  afterAll(async () => {
    await truncate(db, journalEntryLines, journalEntries);
    await db.delete(users).where(eq(users.email, "admin-wallet-rec@jest.test"));
    await app.close();
  });

  test("التقرير بيطلع حساب المحفظة وحركته في الفترة", async () => {
    const res = await report("channel=instapay&from=2021-02-01&to=2021-02-28");
    expect(res.status).toBe(200);
    expect(res.body.account.code).toBe("1.1.3.1.01");
    expect(res.body.ledger).toEqual({ opening: 0, salesDebits: 0, otherDebits: 500, credits: 0, closing: 500 });
    expect(res.body.system.total).toBe(0);
    expect(res.body.transfers).toEqual([]);

    const later = await report("channel=instapay&from=2021-03-01&to=2021-03-31");
    expect(later.body.ledger.opening).toBe(500);
    expect((await report("channel=vodafone_cash")).status).toBe(400);
  });

  test("تحويل رصيد المحفظة للخزنة بيرحّل المبلغ والعمولة وبيقلّل رصيد المحفظة", async () => {
    const cashId = await idOf("1.1.1.1.01");
    const feesId = await idOf("6.3.4");
    const cashBefore = await balance(cashId);
    const feesBefore = await balance(feesId);

    const res = await transfer({ amount: 300, fee: 5, toAccountId: cashId, reference: "تحويل-1" });
    expect(res.status).toBe(201);
    expect(res.body.balanceAfter).toBe(200);
    expect((await balance(cashId)) - cashBefore).toBe(295);
    expect((await balance(feesId)) - feesBefore).toBe(5);

    const after = await report("channel=instapay&from=2021-02-01&to=2021-02-28");
    expect(after.body.ledger.credits).toBe(300);
    expect(after.body.ledger.closing).toBe(200);
    expect(after.body.transfers).toHaveLength(1);
    expect(after.body.transfers[0].amount).toBe(300);
  });

  test("مينفعش تحوّل أكتر من الرصيد، ولا لحساب مش أصول، ولا عمولة أكبر من المبلغ", async () => {
    const cashId = await idOf("1.1.1.1.01");
    expect((await transfer({ amount: 1000, toAccountId: cashId })).status).toBe(400);
    expect((await transfer({ amount: 50, toAccountId: await idOf("4.1.2") })).status).toBe(400);
    expect((await transfer({ amount: 50, fee: 50, toAccountId: cashId })).status).toBe(400);
    expect((await transfer({ amount: 50, toAccountId: await idOf("1.1.3.1.01") })).status).toBe(400);
  });
});
