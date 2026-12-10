import "reflect-metadata";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { AppModule } from "../../../src/app.module";
import { DATABASE } from "../../../src/shared/database/database.module";
import type { Database } from "../../../src/shared/database/database.token";
import {
  accounts,
  amortizationRuns,
  amortizationSchedules,
  bankStatementBalances,
  bankStatementLines,
  custodyHolders,
  custodyTransactions,
  journalEntries,
  journalEntryLines,
  recurringEntries,
  recurringEntryRuns,
} from "../../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { users } from "../../../src/contexts/identity-access/infrastructure/persistence/identity-access.tables";
import { truncate } from "../helpers/db";

const SATAMONI = "00000000-0000-4000-8000-00000000c001";
const EMAIL = "admin-month-end@jest.test";

// القيود المتكررة، العُهد، تسوية البنك، والمصروفات المقدمة والمستحقة.
describe("Accounting - عمليات آخر الشهر", () => {
  let app: INestApplication;
  let token: string;
  let db: Database;

  const http = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const idOf = async (code: string) =>
    (await db.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.company_id, SATAMONI), eq(accounts.code, code))))[0].id;
  const linesOf = async (entryId: string) => {
    const rows = await db
      .select({ code: accounts.code, debit: journalEntryLines.debit, credit: journalEntryLines.credit, ref: journalEntryLines.reference_id })
      .from(journalEntryLines)
      .innerJoin(accounts, eq(accounts.id, journalEntryLines.account_id))
      .where(eq(journalEntryLines.journal_entry_id, entryId));
    return rows.map((r) => ({ code: r.code, debit: Number(r.debit), credit: Number(r.credit), ref: r.ref })).sort((a, b) => a.code.localeCompare(b.code) || b.debit - a.debit);
  };
  const statusOf = async (entryId: string) => (await db.select({ s: journalEntries.status }).from(journalEntries).where(eq(journalEntries.id, entryId)))[0].s;
  const manual = async (date: string, debitCode: string, creditCode: string, amount: number) => {
    const entry = await http()
      .post("/accounting/journal-entries")
      .set(auth())
      .send({
        companyId: SATAMONI,
        entryDate: date,
        lines: [
          { accountId: await idOf(debitCode), debit: amount, credit: 0 },
          { accountId: await idOf(creditCode), debit: 0, credit: amount },
        ],
      });
    expect(entry.status).toBe(201);
    expect((await http().post(`/accounting/journal-entries/${entry.body.id}/post`).set(auth())).status).toBe(201);
    return entry.body.id as string;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    db = app.get<Database>(DATABASE);
    const { UserRepository } = await import("../../../src/contexts/identity-access/infrastructure/persistence/user.repository");
    const { User } = await import("../../../src/contexts/identity-access/domain/user.aggregate");
    const { BcryptPasswordHasher } = await import("../../../src/contexts/identity-access/infrastructure/security/bcrypt-password-hasher");
    const admin = User.register({ name: "أدمن-آخر-الشهر", email: EMAIL, passwordHash: await new BcryptPasswordHasher().hash("12345678"), roles: ["admin"] });
    await new UserRepository(db).save(admin);
    token = (await http().post("/auth/login").send({ email: EMAIL, password: "12345678" })).body.token;
  });

  afterAll(async () => {
    await truncate(db, recurringEntryRuns, recurringEntries, custodyTransactions, custodyHolders, bankStatementLines, bankStatementBalances, amortizationRuns, amortizationSchedules);
    await truncate(db, journalEntryLines, journalEntries);
    await db.delete(users).where(eq(users.email, EMAIL));
    await app.close();
  });

  test("القيود المتكررة: ترحيل الشهر مرة واحدة، المبلغ المتغير، والإلغاء", async () => {
    const rent = await http()
      .post("/accounting/recurring-entries")
      .set(auth())
      .send({ companyId: SATAMONI, name: "إيجار محرم بك", debitAccountId: await idOf("6.2.1"), creditAccountId: await idOf("1.1.1.1.01"), amount: 15000, dayOfMonth: 5, startPeriod: "2017-01" });
    expect(rent.status).toBe(201);
    const elec = await http()
      .post("/accounting/recurring-entries")
      .set(auth())
      .send({ companyId: SATAMONI, name: "كهربا", debitAccountId: await idOf("6.2.2"), creditAccountId: await idOf("2.1.4"), amount: 0, variableAmount: true, dayOfMonth: 28, startPeriod: "2017-02", endPeriod: "2017-12" });
    expect(elec.status).toBe(201);

    const due1 = await http().get(`/accounting/recurring-entries/due?companyId=${SATAMONI}&period=2017-01`).set(auth());
    expect(due1.body.items.map((i: { name: string }) => i.name)).toEqual(["إيجار محرم بك"]); // الكهربا بتبدأ من فبراير

    const due = await http().get(`/accounting/recurring-entries/due?companyId=${SATAMONI}&period=2017-03`).set(auth());
    expect(due.body.items).toHaveLength(2);
    expect(due.body.items.every((i: { status: string }) => i.status === "DUE")).toBe(true);

    // المتغير من غير مبلغ → مرفوض، ومفيش حاجة اترحّلت
    const bad = await http()
      .post("/accounting/recurring-entries/run")
      .set(auth())
      .send({ companyId: SATAMONI, period: "2017-03", items: [{ recurringId: rent.body.id }, { recurringId: elec.body.id }] });
    expect(bad.status).toBe(400);
    expect(await db.select().from(recurringEntryRuns)).toHaveLength(0);

    const run = await http()
      .post("/accounting/recurring-entries/run")
      .set(auth())
      .send({ companyId: SATAMONI, period: "2017-03", items: [{ recurringId: rent.body.id }, { recurringId: elec.body.id, amount: 2350.5 }] });
    expect(run.status).toBe(201);
    expect(run.body).toEqual({ posted: 2, total: 17350.5 });

    const after = await http().get(`/accounting/recurring-entries/due?companyId=${SATAMONI}&period=2017-03`).set(auth());
    const rentItem = after.body.items.find((i: { name: string }) => i.name === "إيجار محرم بك");
    expect(rentItem).toMatchObject({ status: "POSTED", amount: 15000, date: "2017-03-05" });
    expect(await linesOf(rentItem.journalEntryId)).toEqual([
      { code: "1.1.1.1.01", debit: 0, credit: 15000, ref: null },
      { code: "6.2.1", debit: 15000, credit: 0, ref: null },
    ]);

    // مرة تانية لنفس الشهر → مرفوض
    const again = await http().post("/accounting/recurring-entries/run").set(auth()).send({ companyId: SATAMONI, period: "2017-03", items: [{ recurringId: rent.body.id }] });
    expect(again.status).toBe(409);

    // القيد محمي من العكس العادي
    const rev = await http().post(`/accounting/journal-entries/${rentItem.journalEntryId}/reverse`).set(auth()).send({ reason: "تجربة" });
    expect(rev.status).toBe(409);

    // الإلغاء من الشاشة: بيعكس القيد ويسمح بالترحيل تاني
    expect((await http().post(`/accounting/recurring-entries/runs/${rentItem.runId}/undo`).set(auth()).send({ companyId: SATAMONI })).status).toBe(201);
    expect(await statusOf(rentItem.journalEntryId)).toBe("REVERSED");
    const redo = await http().post("/accounting/recurring-entries/run").set(auth()).send({ companyId: SATAMONI, period: "2017-03", items: [{ recurringId: rent.body.id, amount: 16000 }] });
    expect(redo.status).toBe(201);

    // قالب عليه ترحيلات بيتوقف مش بيتمسح
    const del = await http().delete(`/accounting/recurring-entries/${rent.body.id}?companyId=${SATAMONI}`).set(auth());
    expect(del.body).toEqual({ deleted: false });
  });

  test("العُهد: صرف وتسوية بفواتير ورد الباقي، والرصيد لكل شخص", async () => {
    const holder = await http()
      .post("/accounting/custody")
      .set(auth())
      .send({ companyId: SATAMONI, name: "مدير فرع محرم بك", accountId: await idOf("1.1.7.2") });
    expect(holder.status).toBe(201);
    const hid = holder.body.id as string;
    const cash = await idOf("1.1.1.1.01");

    const issue = await http().post(`/accounting/custody/${hid}/transactions`).set(auth()).send({ companyId: SATAMONI, kind: "ISSUE", date: "2017-04-01", amount: 2000, cashAccountId: cash });
    expect(issue.status).toBe(201);
    expect(issue.body.balance).toBe(2000);

    const settle = await http()
      .post(`/accounting/custody/${hid}/transactions`)
      .set(auth())
      .send({
        companyId: SATAMONI,
        kind: "SETTLE",
        date: "2017-04-10",
        description: "فواتير أسبوع",
        lines: [
          { accountId: await idOf("6.2.3"), amount: 300, description: "مياه" },
          { accountId: await idOf("6.2.4"), amount: 450.25, description: "غاز" },
        ],
      });
    expect(settle.status).toBe(201);
    expect(settle.body.balance).toBe(1249.75);

    // رد أكتر من الرصيد → مرفوض
    expect((await http().post(`/accounting/custody/${hid}/transactions`).set(auth()).send({ companyId: SATAMONI, kind: "RETURN", date: "2017-04-15", amount: 1300, cashAccountId: cash })).status).toBe(409);
    const ret = await http().post(`/accounting/custody/${hid}/transactions`).set(auth()).send({ companyId: SATAMONI, kind: "RETURN", date: "2017-04-15", amount: 1000, cashAccountId: cash });
    expect(ret.body.balance).toBe(249.75);

    const txs = await http().get(`/accounting/custody/${hid}/transactions?companyId=${SATAMONI}`).set(auth());
    const s = txs.body.find((t: { kind: string }) => t.kind === "SETTLE");
    expect(s.lines.map((l: { amount: number }) => l.amount).sort()).toEqual([300, 450.25]);
    expect(await linesOf(s.journalEntryId)).toEqual([
      { code: "1.1.7.2", debit: 0, credit: 750.25, ref: hid },
      { code: "6.2.3", debit: 300, credit: 0, ref: null },
      { code: "6.2.4", debit: 450.25, credit: 0, ref: null },
    ]);

    // إلغاء التسوية بيرجّع الرصيد
    expect((await http().post(`/accounting/custody/transactions/${s.id}/void`).set(auth()).send({ companyId: SATAMONI, reason: "فواتير غلط" })).status).toBe(201);
    const list = await http().get(`/accounting/custody?companyId=${SATAMONI}`).set(auth());
    expect(list.body.find((h: { id: string }) => h.id === hid)).toMatchObject({ balance: 1000, oldestOpenIssue: "2017-04-01" });
  });

  test("تسوية البنك: استيراد الكشف، مطابقة تلقائية، قيد لمصاريف البنك، والفرق صفر", async () => {
    const bank = await idOf("1.1.2.1.01");
    // رصيد افتتاحي متطابق قبل الكشف + حركات الشهر في الدفاتر
    await manual("2017-04-30", "1.1.2.1.01", "3.1", 10000);
    await manual("2017-05-03", "1.1.2.1.01", "1.1.1.1.01", 5000); // إيداع
    await manual("2017-05-20", "2.1.4", "1.1.2.1.01", 1200); // دفع بشيك
    await manual("2017-05-31", "1.1.2.1.01", "1.1.1.1.01", 700); // إيداع آخر يوم - لسه ماظهرش في الكشف

    const imp = await http()
      .post("/accounting/bank-reconciliation/import")
      .set(auth())
      .send({
        companyId: SATAMONI,
        accountId: bank,
        lines: [
          { date: "2017-05-01", description: "رصيد مرحل", amount: 10000 },
          { date: "2017-05-04", description: "إيداع نقدي", amount: 5000 },
          { date: "2017-05-22", description: "شيك 1001", reference: "1001", amount: -1200 },
          { date: "2017-05-31", description: "مصاريف إمساك دفاتر", amount: -35 },
          { date: "2017-05-04", description: "إيداع نقدي", amount: 5000 },
        ],
      });
    // آخر سطر مكرر بالظبط → اتجاهل
    expect(imp.body).toEqual({ inserted: 4, skipped: 1 });

    expect((await http().put("/accounting/bank-reconciliation/balance").set(auth()).send({ companyId: SATAMONI, accountId: bank, period: "2017-05", balance: 13765 })).status).toBe(200);
    const auto = await http().post("/accounting/bank-reconciliation/auto-match").set(auth()).send({ companyId: SATAMONI, accountId: bank, period: "2017-05" });
    expect(auto.body.matched).toBe(3);

    let rep = (await http().get(`/accounting/bank-reconciliation?companyId=${SATAMONI}&accountId=${bank}&period=2017-05`).set(auth())).body;
    expect(rep.bookBalance).toBe(14500);
    expect(rep.outstanding.map((o: { amount: number }) => o.amount)).toEqual([700]);
    expect(rep.unrecordedTotal).toBe(-35);
    expect(rep.difference).toBe(0); // 13765 + 700 = 14500 - 35

    // قيد مصاريف البنك من الكشف
    const fee = rep.statementLines.find((l: { amount: number }) => l.amount === -35);
    const post = await http().post(`/accounting/bank-reconciliation/lines/${fee.id}/post`).set(auth()).send({ companyId: SATAMONI, counterAccountId: await idOf("6.3.5") });
    expect(post.status).toBe(201);
    expect(await linesOf(post.body.entryId)).toEqual([
      { code: "1.1.2.1.01", debit: 0, credit: 35, ref: null },
      { code: "6.3.5", debit: 35, credit: 0, ref: null },
    ]);
    rep = (await http().get(`/accounting/bank-reconciliation?companyId=${SATAMONI}&accountId=${bank}&period=2017-05`).set(auth())).body;
    expect(rep).toMatchObject({ bookBalance: 14465, unrecordedTotal: 0, difference: 0 });

    // فك مطابقة الإيداع ومطابقته يدوي، والمبلغ المختلف مرفوض
    const dep = rep.statementLines.find((l: { amount: number }) => l.amount === 5000);
    expect((await http().post(`/accounting/bank-reconciliation/lines/${dep.id}/unmatch`).set(auth()).send({ companyId: SATAMONI })).status).toBe(201);
    rep = (await http().get(`/accounting/bank-reconciliation?companyId=${SATAMONI}&accountId=${bank}&period=2017-05`).set(auth())).body;
    const ledger5000 = rep.outstanding.find((o: { amount: number }) => o.amount === 5000);
    const ledger700 = rep.outstanding.find((o: { amount: number }) => o.amount === 700);
    expect((await http().post(`/accounting/bank-reconciliation/lines/${dep.id}/match`).set(auth()).send({ companyId: SATAMONI, journalLineId: ledger700.journalLineId })).status).toBe(400);
    expect((await http().post(`/accounting/bank-reconciliation/lines/${dep.id}/match`).set(auth()).send({ companyId: SATAMONI, journalLineId: ledger5000.journalLineId })).status).toBe(201);

    // مسح سطر الكشف اللي اتعمل له قيد بيعكس القيد
    expect((await http().delete(`/accounting/bank-reconciliation/lines/${fee.id}?companyId=${SATAMONI}`).set(auth())).status).toBe(200);
    expect(await statusOf(post.body.entryId)).toBe("REVERSED");
    rep = (await http().get(`/accounting/bank-reconciliation?companyId=${SATAMONI}&accountId=${bank}&period=2017-05`).set(auth())).body;
    expect(rep.bookBalance).toBe(14500);
    expect(rep.outstanding.map((o: { amount: number }) => o.amount)).toEqual([700]); // القيد المعكوس وعكسه مش ظاهرين
  });

  test("المصروف المقدم: الدفع والتوزيع الشهري لحد الشهر المختار، والمستحق والسداد بفرق", async () => {
    const pre = await http()
      .post("/accounting/amortization")
      .set(auth())
      .send({
        companyId: SATAMONI,
        kind: "PREPAID",
        name: "إيجار 3 شهور مقدم",
        expenseAccountId: await idOf("6.2.1"),
        balanceAccountId: await idOf("1.1.8.1"),
        totalAmount: 10000,
        startPeriod: "2016-01",
        months: 3,
        paymentAccountId: await idOf("1.1.1.1.01"),
        paymentDate: "2015-12-28",
      });
    expect(pre.status).toBe(201);
    expect(pre.body).toMatchObject({ monthly: 3333.33, remaining: 10000, endPeriod: "2016-03" });
    expect(await linesOf(pre.body.paymentEntryId)).toEqual([
      { code: "1.1.1.1.01", debit: 0, credit: 10000, ref: null },
      { code: "1.1.8.1", debit: 10000, credit: 0, ref: null },
    ]);

    const acc = await http()
      .post("/accounting/amortization")
      .set(auth())
      .send({ companyId: SATAMONI, kind: "ACCRUED", name: "مكافأة ربع سنوية", expenseAccountId: await idOf("6.1.3"), balanceAccountId: await idOf("2.1.4"), totalAmount: 3000, startPeriod: "2016-01", months: 3 });
    expect(acc.status).toBe(201);
    // نوع حساب غلط → مرفوض
    const wrong = await http()
      .post("/accounting/amortization")
      .set(auth())
      .send({ companyId: SATAMONI, kind: "PREPAID", name: "x", expenseAccountId: await idOf("6.2.1"), balanceAccountId: await idOf("2.1.4"), totalAmount: 100, startPeriod: "2016-01", months: 1 });
    expect(wrong.status).toBe(400);

    const prev = await http().get(`/accounting/amortization/preview?companyId=${SATAMONI}&period=2016-02`).set(auth());
    expect(prev.body.items).toHaveLength(4);
    expect(prev.body.total).toBe(8666.66);
    expect((await http().post("/accounting/amortization/run").set(auth()).send({ companyId: SATAMONI, period: "2016-02" })).body).toEqual({ posted: 4, total: 8666.66 });
    expect((await http().post("/accounting/amortization/run").set(auth()).send({ companyId: SATAMONI, period: "2016-03" })).body).toEqual({ posted: 2, total: 4333.34 });

    let list = (await http().get(`/accounting/amortization?companyId=${SATAMONI}`).set(auth())).body;
    expect(list.find((s: { id: string }) => s.id === pre.body.id)).toMatchObject({ postedMonths: 3, postedAmount: 10000, remaining: 0, status: "DONE" });
    expect(list.find((s: { id: string }) => s.id === acc.body.id)).toMatchObject({ postedAmount: 3000, remaining: 3000, status: "DONE" });
    const runs = await db.select().from(amortizationRuns).where(eq(amortizationRuns.schedule_id, pre.body.id));
    expect(runs.map((r) => Number(r.amount)).sort()).toEqual([3333.33, 3333.33, 3333.34]);

    // السداد الفعلي 3200: 3000 من المستحق و200 زيادة على المصروف
    const settle = await http()
      .post(`/accounting/amortization/${acc.body.id}/settle`)
      .set(auth())
      .send({ companyId: SATAMONI, date: "2016-04-05", amountPaid: 3200, paymentAccountId: await idOf("1.1.1.1.01") });
    expect(settle.status).toBe(201);
    expect(settle.body).toMatchObject({ status: "SETTLED", remaining: 0 });
    const [sched] = await db.select().from(amortizationSchedules).where(eq(amortizationSchedules.id, acc.body.id));
    expect(await linesOf(sched.settlement_entry_id!)).toEqual([
      { code: "1.1.1.1.01", debit: 0, credit: 3200, ref: null },
      { code: "2.1.4", debit: 3000, credit: 0, ref: null },
      { code: "6.1.3", debit: 200, credit: 0, ref: null },
    ]);
    // إلغاء السداد وإعادة السداد بأقل → الفرق دائن على المصروف
    expect((await http().post(`/accounting/amortization/${acc.body.id}/unsettle`).set(auth()).send({ companyId: SATAMONI })).status).toBe(201);
    const s2 = await http().post(`/accounting/amortization/${acc.body.id}/settle`).set(auth()).send({ companyId: SATAMONI, date: "2016-04-05", amountPaid: 2900, paymentAccountId: await idOf("1.1.1.1.01") });
    expect(s2.status).toBe(201);

    // إلغاء آخر شهر للمقدم بيعكس قيده
    const undo = await http().post(`/accounting/amortization/${pre.body.id}/undo-last`).set(auth()).send({ companyId: SATAMONI });
    expect(undo.body).toEqual({ period: "2016-03" });
    list = (await http().get(`/accounting/amortization?companyId=${SATAMONI}`).set(auth())).body;
    expect(list.find((s: { id: string }) => s.id === pre.body.id)).toMatchObject({ postedMonths: 2, remaining: 3333.34, status: "ACTIVE" });
  });
});
