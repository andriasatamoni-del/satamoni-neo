import "reflect-metadata";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { and, eq, isNull } from "drizzle-orm";
import { AppModule } from "../../../src/app.module";
import { DATABASE } from "../../../src/shared/database/database.module";
import type { Database } from "../../../src/shared/database/database.token";
import {
  accounts,
  companyPostingAccounts,
  costCenters,
  creditCustomerDocuments,
  creditCustomers,
  journalEntries,
  journalEntryLines,
  withholdingTaxDocuments,
} from "../../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { suppliers } from "../../../src/contexts/procurement/infrastructure/persistence/procurement.tables";
import { users } from "../../../src/contexts/identity-access/infrastructure/persistence/identity-access.tables";
import { businessDateString } from "../../../src/shared/time/business-date";
import { branches } from "../../../src/contexts/branches/infrastructure/persistence/branches.tables";
import { truncate } from "../helpers/db";

const SATAMONI = "00000000-0000-4000-8000-00000000c001";
const EMAIL = "admin-receivables@jest.test";
const daysAgo = (n: number) => new Date(Date.parse(businessDateString()) - n * 86_400_000).toISOString().slice(0, 10);

// مراكز التكلفة، ضرايب الخصم والتحصيل، عملاء الآجل.
describe("Accounting - مراكز التكلفة وضرايب الخصم وعملاء الآجل", () => {
  let app: INestApplication;
  let token: string;
  let db: Database;
  let supplierId: string;
  let addedApMapping: string | null = null;
  const branchIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const idOf = async (code: string) =>
    (await db.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.company_id, SATAMONI), eq(accounts.code, code))))[0].id;
  const linesOf = async (entryId: string) => {
    const rows = await db
      .select({ code: accounts.code, debit: journalEntryLines.debit, credit: journalEntryLines.credit, ref: journalEntryLines.reference_id, cc: journalEntryLines.cost_center_id })
      .from(journalEntryLines)
      .innerJoin(accounts, eq(accounts.id, journalEntryLines.account_id))
      .where(eq(journalEntryLines.journal_entry_id, entryId));
    return rows
      .map((r) => ({ code: r.code, debit: Number(r.debit), credit: Number(r.credit), ref: r.ref, cc: r.cc }))
      .sort((a, b) => a.code.localeCompare(b.code) || b.debit - a.debit);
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
    const admin = User.register({ name: "أدمن-آجل", email: EMAIL, passwordHash: await new BcryptPasswordHasher().hash("12345678"), roles: ["admin"] });
    await new UserRepository(db).save(admin);
    token = (await http().post("/auth/login").send({ email: EMAIL, password: "12345678" })).body.token;
    const [s] = await db.insert(suppliers).values({ name: "مورد-خصم-اختبار", company_id: SATAMONI }).returning({ id: suppliers.id });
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
    await truncate(db, withholdingTaxDocuments, creditCustomerDocuments, creditCustomers);
    await truncate(db, journalEntryLines, journalEntries);
    await truncate(db, costCenters);
    for (const id of branchIds) await db.delete(branches).where(eq(branches.id, id));
    await db.delete(suppliers).where(eq(suppliers.id, supplierId));
    await db.delete(users).where(eq(users.email, EMAIL));
    await app.close();
  });

  test("مراكز التكلفة: القيد اليدوي بيتعلّم بالمركز والتقرير بيجمع ربحية كل مركز", async () => {
    const cc = await http().post("/accounting/cost-centers").set(auth()).send({ companyId: SATAMONI, code: "CK", name: "المطبخ المركزي" });
    expect(cc.status).toBe(201);
    expect((await http().post("/accounting/cost-centers").set(auth()).send({ companyId: SATAMONI, code: "CK", name: "تاني" })).status).toBe(409);

    const entry = await http()
      .post("/accounting/journal-entries")
      .set(auth())
      .send({
        companyId: SATAMONI,
        entryDate: daysAgo(2),
        lines: [
          { accountId: await idOf("1.1.1.1.01"), debit: 1000, credit: 0 },
          { accountId: await idOf("4.1.1"), debit: 0, credit: 1000, costCenterId: cc.body.id },
        ],
      });
    expect(entry.status).toBe(201);
    expect((await http().post(`/accounting/journal-entries/${entry.body.id}/post`).set(auth())).status).toBe(201);
    expect((await linesOf(entry.body.id)).find((l) => l.code === "4.1.1")?.cc).toBe(cc.body.id);

    const bogus = await http()
      .post("/accounting/journal-entries")
      .set(auth())
      .send({
        companyId: SATAMONI,
        lines: [
          { accountId: await idOf("6.6.2"), debit: 5, credit: 0, costCenterId: "00000000-0000-4000-8000-000000000999" },
          { accountId: await idOf("1.1.1.1.01"), debit: 0, credit: 5 },
        ],
      });
    expect(bogus.status).toBe(400);

    const rep = await http().get(`/accounting/reports/cost-centers?companyId=${SATAMONI}&from=${daysAgo(10)}&to=${businessDateString()}`).set(auth());
    expect(rep.status).toBe(200);
    const row = rep.body.rows.find((r: { costCenterId: string }) => r.costCenterId === cc.body.id);
    expect(row).toMatchObject({ revenue: 1000, cogs: 0, expenses: 0, net: 1000 });

    // إيقاف المركز بيمنع استخدامه
    expect((await http().put(`/accounting/cost-centers/${cc.body.id}`).set(auth()).send({ companyId: SATAMONI, code: "CK", name: "المطبخ المركزي", isActive: false })).status).toBe(200);
    const blocked = await http()
      .post("/accounting/journal-entries")
      .set(auth())
      .send({
        companyId: SATAMONI,
        lines: [
          { accountId: await idOf("6.6.2"), debit: 5, credit: 0, costCenterId: cc.body.id },
          { accountId: await idOf("1.1.1.1.01"), debit: 0, credit: 5 },
        ],
      });
    expect(blocked.status).toBe(400);
  });

  test("مركز الفرع: قيود الفرع من غير مركز بتتحسب على مركز الفرع، والمركز الصريح بيكسب", async () => {
    const [b1, b2] = await db.insert(branches).values([{ name: "مركز-فرع-أ", company_id: SATAMONI }, { name: "مركز-فرع-ب", company_id: SATAMONI }]).returning({ id: branches.id });
    branchIds.push(b1.id, b2.id);
    const linked = await http().post("/accounting/cost-centers").set(auth()).send({ companyId: SATAMONI, code: "B1", name: "فرع أ", branchId: b1.id });
    expect(linked.status).toBe(201);
    expect(linked.body).toMatchObject({ branchId: b1.id, branchName: "مركز-فرع-أ" });
    // الفرع مايتربطش بمركزين
    expect((await http().post("/accounting/cost-centers").set(auth()).send({ companyId: SATAMONI, code: "B1X", name: "تاني", branchId: b1.id })).status).toBe(409);

    // مركز لكل فرع لسه مالوش: لازم يعمل لفرع ب (وأي فروع تانية في الشركة) ومايكررش فرع أ
    const gen = await http().post("/accounting/cost-centers/from-branches").set(auth()).send({ companyId: SATAMONI });
    expect(gen.status).toBe(201);
    const c2 = gen.body.centers.find((c: { branchId: string }) => c.branchId === b2.id);
    expect(c2).toMatchObject({ name: "مركز-فرع-ب" });
    expect(c2.code).toMatch(/^BR-\d+$/);
    expect(gen.body.centers.filter((c: { branchId: string }) => c.branchId === b1.id)).toHaveLength(1);
    expect((await http().post("/accounting/cost-centers/from-branches").set(auth()).send({ companyId: SATAMONI })).body.created).toBe(0);

    const explicit = (await http().get(`/accounting/cost-centers?companyId=${SATAMONI}`).set(auth())).body.find((c: { code: string }) => c.code === "CK");
    await http().put(`/accounting/cost-centers/${explicit.id}`).set(auth()).send({ companyId: SATAMONI, code: "CK", name: "المطبخ المركزي", isActive: true });
    const post = async (lines: object[]) => {
      const e = await http().post("/accounting/journal-entries").set(auth()).send({ companyId: SATAMONI, branchId: b1.id, entryDate: daysAgo(1), lines });
      expect(e.status).toBe(201);
      expect((await http().post(`/accounting/journal-entries/${e.body.id}/post`).set(auth())).status).toBe(201);
    };
    // مصروف 300 على فرع أ من غير مركز، و 50 عليه مركز صريح (المطبخ)
    await post([
      { accountId: await idOf("6.6.2"), debit: 300, credit: 0 },
      { accountId: await idOf("6.6.2"), debit: 50, credit: 0, costCenterId: explicit.id },
      { accountId: await idOf("1.1.1.1.01"), debit: 0, credit: 350 },
    ]);
    const rep = (await http().get(`/accounting/reports/cost-centers?companyId=${SATAMONI}&from=${daysAgo(10)}&to=${businessDateString()}`).set(auth())).body;
    expect(rep.rows.find((r: { costCenterId: string }) => r.costCenterId === linked.body.id)).toMatchObject({ expenses: 300 });
    expect(rep.rows.find((r: { costCenterId: string }) => r.costCenterId === explicit.id)).toMatchObject({ expenses: 50 });

    // فك الربط: القيد يرجع «غير موزّع» من غير ما يتعدل
    expect((await http().put(`/accounting/cost-centers/${linked.body.id}`).set(auth()).send({ companyId: SATAMONI, code: "B1", name: "فرع أ", branchId: null })).body.branchId).toBeNull();
    const rep2 = (await http().get(`/accounting/reports/cost-centers?companyId=${SATAMONI}&from=${daysAgo(10)}&to=${businessDateString()}`).set(auth())).body;
    expect(rep2.rows.find((r: { costCenterId: string | null }) => r.costCenterId === null)?.expenses).toBeGreaterThanOrEqual(300);
  });

  test("ضرايب الخصم: الخصم من المورد بيقلل رصيده، والتوريد بيقفل المستحق، والتقرير بيطابق الدفاتر", async () => {
    const q = `${businessDateString().slice(0, 4)}-Q${Math.ceil(Number(businessDateString().slice(5, 7)) / 3)}`;
    const w = await http()
      .post("/accounting/withholding-tax/documents")
      .set(auth())
      .send({ companyId: SATAMONI, kind: "WITHHELD_FROM_SUPPLIER", date: businessDateString(), supplierId, taxRegistrationNumber: "123-456-789", baseAmount: 2000, rate: 1, taxAmount: 20 });
    expect(w.status).toBe(201);
    expect(w.body).toMatchObject({ partyName: "مورد-خصم-اختبار", quarter: q, taxAmount: 20 });
    expect(await linesOf(w.body.journalEntryId)).toEqual([
      { code: "2.1.1.1.01", debit: 20, credit: 0, ref: supplierId, cc: null },
      { code: "2.1.8", debit: 0, credit: 20, ref: null, cc: null },
    ]);

    // القيد محمي من العكس اليدوي
    expect((await http().post(`/accounting/journal-entries/${w.body.journalEntryId}/reverse`).set(auth()).send({ reason: "x" })).status).toBe(409);

    const pay = await http()
      .post("/accounting/withholding-tax/documents")
      .set(auth())
      .send({ companyId: SATAMONI, kind: "PAYMENT", date: businessDateString(), quarter: q, taxAmount: 15, counterAccountId: await idOf("1.1.2.1.01") });
    expect(pay.status).toBe(201);
    expect(
      (await http().post("/accounting/withholding-tax/documents").set(auth()).send({ companyId: SATAMONI, kind: "PAYMENT", date: businessDateString(), taxAmount: 1, counterAccountId: await idOf("6.6.2") })).status
    ).toBe(400);

    const rep = await http().get(`/accounting/withholding-tax/report?companyId=${SATAMONI}&quarter=${q}`).set(auth());
    expect(rep.status).toBe(200);
    expect(rep.body).toMatchObject({ withheldFromSuppliers: 20, payments: 15, closingPayable: 5, ledgerPayable: 5 });
    expect(rep.body.byParty).toEqual([{ partyName: "مورد-خصم-اختبار", taxRegistrationNumber: "123-456-789", baseAmount: 2000, taxAmount: 20, count: 1 }]);

    expect((await http().post(`/accounting/withholding-tax/documents/${pay.body.id}/void`).set(auth()).send({ companyId: SATAMONI, reason: "غلط" })).status).toBe(201);
    const after = await http().get(`/accounting/withholding-tax/report?companyId=${SATAMONI}&quarter=${q}`).set(auth());
    expect(after.body).toMatchObject({ payments: 0, closingPayable: 20, ledgerPayable: 20 });
  });

  test("عملاء الآجل: فاتورة وحد ائتمان وتحصيل بخصم ضريبة وأعمار ديون وكشف حساب وإلغاء", async () => {
    const cc = (await http().post("/accounting/cost-centers").set(auth()).send({ companyId: SATAMONI, code: "EV", name: "حفلات" })).body;
    const c = await http()
      .post("/accounting/credit-customers")
      .set(auth())
      .send({ companyId: SATAMONI, name: "شركة اختبار", taxRegistrationNumber: "999-111-222", creditLimit: 1000, paymentTermsDays: 30 });
    expect(c.status).toBe(201);
    expect(c.body.account.code).toBe("1.1.5.1");
    const customerId = c.body.id as string;
    const rev = await idOf("4.1.1");

    const inv1 = await http()
      .post("/accounting/credit-customers/documents")
      .set(auth())
      .send({ companyId: SATAMONI, customerId, kind: "INVOICE", date: daysAgo(60), amount: 800, counterAccountId: rev, costCenterId: cc.id, documentNumber: "F-1" });
    expect(inv1.status).toBe(201);
    expect(inv1.body.dueDate).toBe(daysAgo(30));
    expect(await linesOf(inv1.body.journalEntryId)).toEqual([
      { code: "1.1.5.1", debit: 800, credit: 0, ref: customerId, cc: null },
      { code: "4.1.1", debit: 0, credit: 800, ref: null, cc: cc.id },
    ]);

    const over = { companyId: SATAMONI, customerId, kind: "INVOICE", date: businessDateString(), amount: 300, counterAccountId: rev };
    expect((await http().post("/accounting/credit-customers/documents").set(auth()).send(over)).status).toBe(409);
    expect((await http().post("/accounting/credit-customers/documents").set(auth()).send({ ...over, allowOverLimit: true })).status).toBe(201);

    const receipt = await http()
      .post("/accounting/credit-customers/documents")
      .set(auth())
      .send({ companyId: SATAMONI, customerId, kind: "RECEIPT", date: businessDateString(), amount: 500, withholdingAmount: 5, counterAccountId: await idOf("1.1.2.1.01") });
    expect(receipt.status).toBe(201);
    expect(await linesOf(receipt.body.journalEntryId)).toEqual([
      { code: "1.1.2.1.01", debit: 495, credit: 0, ref: null, cc: null },
      { code: "1.1.5.1", debit: 0, credit: 500, ref: customerId, cc: null },
      { code: "1.1.5.4", debit: 5, credit: 0, ref: null, cc: null },
    ]);
    const [whtDoc] = await db.select().from(withholdingTaxDocuments).where(eq(withholdingTaxDocuments.credit_customer_document_id, receipt.body.id));
    expect(whtDoc).toMatchObject({ kind: "WITHHELD_BY_CUSTOMER", party_name: "شركة اختبار", status: "ACTIVE" });
    // الخصم المرتبط بالتحصيل مايتلغيش لوحده
    expect((await http().post(`/accounting/withholding-tax/documents/${whtDoc.id}/void`).set(auth()).send({ companyId: SATAMONI, reason: "x" })).status).toBe(409);

    const aging = await http().get(`/accounting/credit-customers/aging?companyId=${SATAMONI}`).set(auth());
    expect(aging.status).toBe(200);
    expect(aging.body.rows.find((r: { customerId: string }) => r.customerId === customerId)).toMatchObject({
      balance: 600,
      current: 300,
      d1_30: 300,
      d31_60: 0,
      ledgerBalance: 600,
    });

    const st = await http().get(`/accounting/credit-customers/${customerId}/statement?companyId=${SATAMONI}&from=${daysAgo(5)}`).set(auth());
    expect(st.status).toBe(200);
    expect(st.body.opening).toBe(800);
    expect(st.body.lines.map((l: { balance: number }) => l.balance)).toEqual([1100, 600]);
    expect(st.body.closing).toBe(600);

    expect((await http().post(`/accounting/credit-customers/documents/${receipt.body.id}/void`).set(auth()).send({ companyId: SATAMONI, reason: "شيك مرتد" })).status).toBe(201);
    const [whtAfter] = await db.select().from(withholdingTaxDocuments).where(eq(withholdingTaxDocuments.id, whtDoc.id));
    expect(whtAfter.status).toBe("VOIDED");
    const list = await http().get(`/accounting/credit-customers?companyId=${SATAMONI}`).set(auth());
    expect(list.body.find((x: { id: string }) => x.id === customerId)).toMatchObject({ balance: 1100, overdue: 800 });

    const cn = await http()
      .post("/accounting/credit-customers/documents")
      .set(auth())
      .send({ companyId: SATAMONI, customerId, kind: "CREDIT_NOTE", date: businessDateString(), amount: 100 });
    expect(cn.status).toBe(201);
    expect(cn.body.counterAccount.code).toBe("4.3.2");
  });
});
