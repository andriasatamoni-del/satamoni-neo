import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { and, eq, isNull, sql } from "drizzle-orm";
import { AppModule } from "../../../src/app.module";
import { DATABASE } from "../../../src/shared/database/database.module";
import type { Database } from "../../../src/shared/database/database.token";
import { accounts, budgetLines, companyPostingAccounts, journalEntries, journalEntryLines, vatDocuments } from "../../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { suppliers } from "../../../src/contexts/procurement/infrastructure/persistence/procurement.tables";
import { users } from "../../../src/contexts/identity-access/infrastructure/persistence/identity-access.tables";
import { truncate } from "../helpers/db";

const SATAMONI = "00000000-0000-4000-8000-00000000c001";
const EMAIL = "admin-budget-vat@jest.test";

// أعمار الموردين، الموازنة التقديرية مقابل الفعلي، وضريبة القيمة المضافة (فواتير ضريبية بس).
describe("Accounting - أعمار الموردين والموازنة وضريبة القيمة المضافة", () => {
  let app: INestApplication;
  let token: string;
  let db: Database;
  let supplierId: string;
  let addedApMapping: string | null = null;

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
    return rows.map((r) => ({ code: r.code, debit: Number(r.debit), credit: Number(r.credit), ref: r.ref })).sort((a, b) => a.code.localeCompare(b.code));
  };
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
  /** قيد على حساب المورد مربوط بالمورد (زي قيد استلام بضاعة أو سداد) */
  const supplierEntry = async (date: string, amount: number, kind: "invoice" | "payment") => {
    const ap = await idOf("2.1.1.1.01");
    const other = await idOf(kind === "invoice" ? "1.1.6.4" : "1.1.1.1.01");
    const id = randomUUID();
    await db.transaction(async (t) => {
      await t.insert(journalEntries).values({ id, entry_date: new Date(`${date}T00:00:00Z`), source_type: "test_supplier", source_id: id, status: "DRAFT", company_id: SATAMONI, description: `${kind} ${date}` });
      await t.insert(journalEntryLines).values([
        { journal_entry_id: id, account_id: kind === "invoice" ? other : ap, debit: amount, credit: 0, ...(kind === "payment" ? { reference_type: "supplier", reference_id: supplierId } : {}) },
        { journal_entry_id: id, account_id: kind === "invoice" ? ap : other, debit: 0, credit: amount, ...(kind === "invoice" ? { reference_type: "supplier", reference_id: supplierId } : {}) },
      ]);
      await t.update(journalEntries).set({ status: "POSTED", posted_at: new Date() }).where(eq(journalEntries.id, id));
    });
    return id;
  };
  const aging = async (asOf: string) => {
    const res = await http().get(`/accounting/reports/supplier-aging?companyId=${SATAMONI}&asOf=${asOf}`).set(auth());
    expect(res.status).toBe(200);
    return res.body.suppliers.find((s: { supplierId: string }) => s.supplierId === supplierId);
  };
  const vatReport = async (from: string, to = from) => {
    const res = await http().get(`/accounting/vat/report?companyId=${SATAMONI}&from=${from}&to=${to}`).set(auth());
    expect(res.status).toBe(200);
    return res.body;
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
    const admin = User.register({ name: "أدمن-موازنة", email: EMAIL, passwordHash: await new BcryptPasswordHasher().hash("12345678"), roles: ["admin"] });
    await new UserRepository(db).save(admin);
    token = (await http().post("/auth/login").send({ email: EMAIL, password: "12345678" })).body.token;
    const [s] = await db.insert(suppliers).values({ name: "مورد-أعمار-اختبار", company_id: SATAMONI }).returning({ id: suppliers.id });
    supplierId = s.id;
    const ap = await db
      .select({ id: companyPostingAccounts.id })
      .from(companyPostingAccounts)
      .where(and(eq(companyPostingAccounts.company_id, SATAMONI), eq(companyPostingAccounts.role, "supplier_payable"), isNull(companyPostingAccounts.branch_id)));
    if (ap.length === 0) {
      const [m] = await db.insert(companyPostingAccounts).values({ company_id: SATAMONI, role: "supplier_payable", account_id: await idOf("2.1.1.1.01") }).returning({ id: companyPostingAccounts.id });
      addedApMapping = m.id;
    }
  });

  afterAll(async () => {
    if (addedApMapping) await db.delete(companyPostingAccounts).where(eq(companyPostingAccounts.id, addedApMapping));
    await db.delete(vatDocuments).where(eq(vatDocuments.company_id, SATAMONI));
    await db.delete(budgetLines).where(eq(budgetLines.company_id, SATAMONI));
    await truncate(db, journalEntryLines, journalEntries);
    await db.delete(suppliers).where(eq(suppliers.id, supplierId));
    await db.delete(users).where(eq(users.email, EMAIL));
    await app.close();
  });

  test("أعمار الموردين: السداد بيتخصم من أقدم فاتورة والباقي بيتوزع على الشرايح", async () => {
    await supplierEntry("2018-01-10", 1000, "invoice");
    await supplierEntry("2018-02-01", 800, "payment");
    await supplierEntry("2018-03-01", 500, "invoice");
    await supplierEntry("2018-03-25", 300, "invoice");

    const row = await aging("2018-03-31");
    expect(row).toMatchObject({ balance: 1000, advance: 0, oldestOpenDate: "2018-01-10", lastPaymentDate: "2018-02-01" });
    expect(row.buckets).toEqual({ d0_30: 800, d31_60: 0, d61_90: 200, d90_plus: 0 });
    expect(row.openItems.map((i: { date: string; remaining: number }) => [i.date, i.remaining])).toEqual([
      ["2018-03-25", 300],
      ["2018-03-01", 500],
      ["2018-01-10", 200],
    ]);

    // في تاريخ قبل كده: الفواتير اللي بعده مش داخلة
    const early = await aging("2018-02-15");
    expect(early).toMatchObject({ balance: 200 });
    expect(early.buckets.d31_60).toBe(200);
  });

  test("الموازنة: حفظ موازنة عامة ومقارنتها بالفعلي، والفعلي بيظهر كمرجع في السنة اللي بعدها", async () => {
    await manual("2018-01-15", "1.1.1.1.01", "4.1.1", 1200);
    await manual("2018-01-20", "6.7.3", "1.1.1.1.01", 150);
    const rev = await idOf("4.1.1");
    const exp = await idOf("6.7.3");

    const saved = await http()
      .put("/accounting/budget")
      .set(auth())
      .send({ companyId: SATAMONI, year: 2018, lines: [{ accountId: rev, months: Array(12).fill(1000) }, { accountId: exp, months: Array(12).fill(100) }] });
    expect(saved.status).toBe(200);
    expect(saved.body.saved).toBe(24);

    const bad = await http().put("/accounting/budget").set(auth()).send({ companyId: SATAMONI, year: 2018, lines: [{ accountId: await idOf("1.1.1.1.01"), months: Array(12).fill(5) }] });
    expect(bad.status).toBe(400);

    const got = await http().get(`/accounting/budget?companyId=${SATAMONI}&year=2018`).set(auth());
    expect(got.body.accounts.find((a: { accountId: string }) => a.accountId === rev)).toMatchObject({ total: 12000 });

    const vs = await http().get(`/accounting/reports/budget-vs-actual?companyId=${SATAMONI}&year=2018&fromMonth=1&toMonth=1`).set(auth());
    expect(vs.status).toBe(200);
    const revSec = vs.body.sections.find((s: { type: string }) => s.type === "REVENUE");
    expect(revSec.lines.find((l: { accountId: string }) => l.accountId === rev)).toMatchObject({ budget: 1000, actual: 1200, variance: 200, percent: 120 });
    const expSec = vs.body.sections.find((s: { type: string }) => s.type === "EXPENSE");
    expect(expSec.lines.find((l: { accountId: string }) => l.accountId === exp)).toMatchObject({ budget: 100, actual: 150, variance: -50 });
    expect(vs.body.netProfit).toEqual({ budget: 900, actual: 1050, variance: 150 });

    const next = await http().get(`/accounting/budget?companyId=${SATAMONI}&year=2019`).set(auth());
    expect(next.body.accounts.find((a: { accountId: string }) => a.accountId === rev).previousYearActual[0]).toBe(1200);

    // صف أصفار بيمسح موازنة الحساب
    await http().put("/accounting/budget").set(auth()).send({ companyId: SATAMONI, year: 2018, lines: [{ accountId: exp, months: Array(12).fill(0) }] });
    const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(budgetLines).where(and(eq(budgetLines.company_id, SATAMONI), eq(budgetLines.account_id, exp)));
    expect(n.n).toBe(0);
  });

  test("الضريبة: فاتورة بيع ضريبية بتشيل الضريبة من الإيراد، والشراء بيزود رصيد المورد، والسداد بيقفل المستحق", async () => {
    const sale = await http()
      .post("/accounting/vat/documents")
      .set(auth())
      .send({ companyId: SATAMONI, kind: "SALE", date: "2018-01-20", counterAccountId: await idOf("4.1.1"), documentNumber: "T-1", partyName: "شركة عميل", netAmount: 1000, vatAmount: 140, rate: 14 });
    expect(sale.status).toBe(201);
    expect(sale.body).toMatchObject({ period: "2018-01", vatAmount: 140, counterAccount: { code: "4.1.1" } });
    expect(await linesOf(sale.body.journalEntryId)).toEqual([
      { code: "2.1.5", debit: 0, credit: 140, ref: null },
      { code: "4.1.1", debit: 140, credit: 0, ref: null },
    ]);

    const purchase = await http()
      .post("/accounting/vat/documents")
      .set(auth())
      .send({ companyId: SATAMONI, kind: "PURCHASE", date: "2018-01-22", supplierId, documentNumber: "S-9", netAmount: 500, vatAmount: 70, rate: 14 });
    expect(purchase.status).toBe(201);
    expect(purchase.body.partyName).toBe("مورد-أعمار-اختبار");
    expect(await linesOf(purchase.body.journalEntryId)).toEqual([
      { code: "2.1.1.1.01", debit: 0, credit: 70, ref: supplierId },
      { code: "2.1.5", debit: 70, credit: 0, ref: null },
    ]);
    // الضريبة اتضافت على رصيد المورد
    expect((await aging("2018-03-31")).balance).toBe(1070);

    const pay = await http()
      .post("/accounting/vat/documents")
      .set(auth())
      .send({ companyId: SATAMONI, kind: "PAYMENT", date: "2018-02-10", period: "2018-01", vatAmount: 50, counterAccountId: await idOf("1.1.1.1.01") });
    expect(pay.status).toBe(201);
    const badPay = await http().post("/accounting/vat/documents").set(auth()).send({ companyId: SATAMONI, kind: "PAYMENT", date: "2018-02-10", vatAmount: 50, counterAccountId: await idOf("6.7.3") });
    expect(badPay.status).toBe(400);

    const jan = await vatReport("2018-01");
    expect(jan).toMatchObject({ previousBalance: 0, output: { vat: 140, net: 1000, count: 1 }, input: { vat: 70, net: 500 }, netForPeriod: 70, payments: 50, closingBalance: 20, ledgerBalance: 70 });
    const feb = await vatReport("2018-02");
    expect(feb).toMatchObject({ previousBalance: 20, netForPeriod: 0, payments: 0, closingBalance: 20, ledgerBalance: 20 });

    // قيد الضريبة محمي من زرار العكس العادي
    const rev = await http().post(`/accounting/journal-entries/${sale.body.journalEntryId}/reverse`).set(auth()).send({ reason: "تجربة" });
    expect(rev.status).toBe(409);

    const voided = await http().post(`/accounting/vat/documents/${sale.body.id}/void`).set(auth()).send({ companyId: SATAMONI, reason: "فاتورة غلط" });
    expect(voided.status).toBe(201);
    const [orig] = await db.select({ status: journalEntries.status }).from(journalEntries).where(eq(journalEntries.id, sale.body.journalEntryId));
    expect(orig.status).toBe("REVERSED");
    const after = await vatReport("2018-01");
    expect(after).toMatchObject({ output: { vat: 0, count: 0 }, closingBalance: -120 });
    expect(after.documents.find((d: { id: string }) => d.id === sale.body.id).status).toBe("VOIDED");
    const again = await http().post(`/accounting/vat/documents/${sale.body.id}/void`).set(auth()).send({ companyId: SATAMONI, reason: "تاني" });
    expect(again.status).toBe(409);
  });
});
