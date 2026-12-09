import "reflect-metadata";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { AppModule } from "../../../src/app.module";
import { DATABASE } from "../../../src/shared/database/database.module";
import type { Database } from "../../../src/shared/database/database.token";
import { accounts, journalEntries, journalEntryLines } from "../../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { branches } from "../../../src/contexts/branches/infrastructure/persistence/branches.tables";
import { users } from "../../../src/contexts/identity-access/infrastructure/persistence/identity-access.tables";
import { truncate } from "../helpers/db";

const SATAMONI = "00000000-0000-4000-8000-00000000c001";

// ربحية الفروع: إيراد/تكلفة/مصروفات كل فرع من القيود، والمصروفات العامة في عمود لوحدها أو متوزعة بنسبة الإيراد.
describe("Accounting - ربحية كل فرع", () => {
  let app: INestApplication;
  let token: string;
  let db: Database;
  let branchA: string;
  let branchB: string;

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const idOf = async (code: string) =>
    (await db.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.company_id, SATAMONI), eq(accounts.code, code))))[0].id;
  const post = async (branchId: string | undefined, debitCode: string, creditCode: string, amount: number) => {
    const entry = await request(app.getHttpServer()).post("/accounting/journal-entries").set(auth()).send({
      companyId: SATAMONI,
      branchId,
      entryDate: "2021-04-10",
      lines: [
        { accountId: await idOf(debitCode), debit: amount, credit: 0 },
        { accountId: await idOf(creditCode), debit: 0, credit: amount },
      ],
    });
    expect(entry.status).toBe(201);
    expect((await request(app.getHttpServer()).post(`/accounting/journal-entries/${entry.body.id}/post`).set(auth())).status).toBe(201);
  };
  const report = (q = "") =>
    request(app.getHttpServer()).get(`/accounting/reports/branch-profitability?companyId=${SATAMONI}&from=2021-04-01&to=2021-04-30${q}`).set(auth());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    db = app.get<Database>(DATABASE);

    const { UserRepository } = await import("../../../src/contexts/identity-access/infrastructure/persistence/user.repository");
    const { User } = await import("../../../src/contexts/identity-access/domain/user.aggregate");
    const { BcryptPasswordHasher } = await import("../../../src/contexts/identity-access/infrastructure/security/bcrypt-password-hasher");
    const admin = User.register({ name: "أدمن-ربحية", email: "admin-branch-profit@jest.test", passwordHash: await new BcryptPasswordHasher().hash("12345678"), roles: ["admin"] });
    await new UserRepository(db).save(admin);
    token = (await request(app.getHttpServer()).post("/auth/login").send({ email: "admin-branch-profit@jest.test", password: "12345678" })).body.token;

    const [a, b] = await db.insert(branches).values([{ name: "ربحية-أ", company_id: SATAMONI }, { name: "ربحية-ب", company_id: SATAMONI }]).returning({ id: branches.id });
    branchA = a.id;
    branchB = b.id;

    const cash = "1.1.1.1.01";
    await post(branchA, cash, "4.1.2", 3000); // إيراد أ
    await post(branchB, cash, "4.1.2", 1000); // إيراد ب
    await post(branchA, "5.1", "1.1.6.4", 1200); // تكلفة أ
    await post(branchB, "5.1", "1.1.6.4", 500); // تكلفة ب
    await post(branchA, "6.2.1", cash, 300); // مصروف مباشر أ
    await post(undefined, "6.2.1", cash, 800); // مصروف عام (إدارة)
  });

  afterAll(async () => {
    await truncate(db, journalEntryLines, journalEntries);
    await db.delete(branches).where(inArray(branches.id, [branchA, branchB]));
    await db.delete(users).where(eq(users.email, "admin-branch-profit@jest.test"));
    await app.close();
  });

  test("كل فرع بإيراده وتكلفته ومصروفه، والعام في عمود لوحده", async () => {
    const res = await report();
    expect(res.status).toBe(200);
    const col = (id: string | null) => res.body.columns.find((c: { branchId: string | null }) => c.branchId === id);
    expect(col(branchA)).toMatchObject({ revenue: 3000, cogs: 1200, grossProfit: 1800, grossMarginPct: 60, expenses: 300, contribution: 1500, netProfit: 1500 });
    expect(col(branchB)).toMatchObject({ revenue: 1000, cogs: 500, grossProfit: 500, expenses: 0, contribution: 500 });
    expect(col(null)).toMatchObject({ revenue: 0, expenses: 800, netProfit: -800 });
    expect(res.body.total).toMatchObject({ revenue: 4000, cogs: 1700, expenses: 1100, netProfit: 1200 });
    const salaries = res.body.lines.find((l: { code: string }) => l.code === "6.2.1");
    expect(salaries.section).toBe("expense");
    expect(salaries.total).toBe(1100);
  });

  test("توزيع المصروفات العامة بنسبة الإيراد بيحافظ على الإجمالي", async () => {
    const res = await report("&allocation=revenue");
    const col = (id: string | null) => res.body.columns.find((c: { branchId: string | null }) => c.branchId === id);
    expect(col(branchA)).toMatchObject({ allocatedOverhead: 600, netProfit: 900, netMarginPct: 30 });
    expect(col(branchB)).toMatchObject({ allocatedOverhead: 200, netProfit: 300 });
    expect(col(null).netProfit).toBe(0);
    const sum = res.body.columns.reduce((s: number, c: { netProfit: number }) => s + c.netProfit, 0);
    expect(sum).toBe(res.body.total.netProfit);
  });
});
