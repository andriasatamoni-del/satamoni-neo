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
  fixedAssetDepreciation,
  fixedAssets,
  journalEntries,
  journalEntryLines,
} from "../../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { branches } from "../../../src/contexts/branches/infrastructure/persistence/branches.tables";
import { users } from "../../../src/contexts/identity-access/infrastructure/persistence/identity-access.tables";
import { truncate } from "../helpers/db";

const SATAMONI = "00000000-0000-4000-8000-00000000c001";
const EMAIL = "admin-fixed-assets@jest.test";

// الأصول الثابتة (شراء، إهلاك شهري بالقسط الثابت، إلغاء الإهلاك، بيع) وقائمة التدفقات النقدية.
describe("Accounting - الأصول الثابتة والإهلاك وقائمة التدفقات النقدية", () => {
  let app: INestApplication;
  let token: string;
  let db: Database;
  let branchId: string;
  let ovenId: string;
  let furnitureId: string;

  const http = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const idOf = async (code: string) =>
    (await db.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.company_id, SATAMONI), eq(accounts.code, code))))[0].id;
  const linesOf = async (entryId: string) => {
    const rows = await db
      .select({ code: accounts.code, debit: journalEntryLines.debit, credit: journalEntryLines.credit })
      .from(journalEntryLines)
      .innerJoin(accounts, eq(accounts.id, journalEntryLines.account_id))
      .where(eq(journalEntryLines.journal_entry_id, entryId));
    return rows.map((r) => ({ code: r.code, debit: Number(r.debit), credit: Number(r.credit) })).sort((a, b) => a.code.localeCompare(b.code));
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
  };
  const preview = (period: string) => http().get(`/accounting/depreciation/preview?companyId=${SATAMONI}&period=${period}`).set(auth());
  const run = (period: string) => http().post("/accounting/depreciation/run").set(auth()).send({ companyId: SATAMONI, period });
  const undo = (period: string) => http().post("/accounting/depreciation/undo").set(auth()).send({ companyId: SATAMONI, period });
  const asset = async (id: string) => (await http().get(`/accounting/fixed-assets?companyId=${SATAMONI}`).set(auth())).body.find((a: { id: string }) => a.id === id);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    db = app.get<Database>(DATABASE);

    const { UserRepository } = await import("../../../src/contexts/identity-access/infrastructure/persistence/user.repository");
    const { User } = await import("../../../src/contexts/identity-access/domain/user.aggregate");
    const { BcryptPasswordHasher } = await import("../../../src/contexts/identity-access/infrastructure/security/bcrypt-password-hasher");
    const admin = User.register({ name: "أدمن-أصول", email: EMAIL, passwordHash: await new BcryptPasswordHasher().hash("12345678"), roles: ["admin"] });
    await new UserRepository(db).save(admin);
    token = (await http().post("/auth/login").send({ email: EMAIL, password: "12345678" })).body.token;
    const [b] = await db.insert(branches).values({ name: "أصول-فرع", company_id: SATAMONI }).returning({ id: branches.id });
    branchId = b.id;
  });

  afterAll(async () => {
    await db.delete(fixedAssetDepreciation).where(eq(fixedAssetDepreciation.company_id, SATAMONI));
    await db.delete(fixedAssets).where(eq(fixedAssets.company_id, SATAMONI));
    await truncate(db, journalEntryLines, journalEntries);
    await db.delete(branches).where(eq(branches.id, branchId));
    await db.delete(users).where(eq(users.email, EMAIL));
    await app.close();
  });

  test("شراء أصل من الخزنة بيعمل قيد شراء، وأصل قديم بيتسجّل بإهلاكه السابق من غير قيد", async () => {
    const oven = await http()
      .post("/accounting/fixed-assets")
      .set(auth())
      .send({
        companyId: SATAMONI,
        name: "فرن بيتزا",
        branchId,
        assetAccountId: await idOf("1.2.1"),
        acquisitionDate: "2019-01-15",
        cost: 12000,
        usefulLifeMonths: 12,
        paymentAccountId: await idOf("1.1.1.1.01"),
      });
    expect(oven.status).toBe(201);
    expect(oven.body).toMatchObject({ monthlyDepreciation: 1000, bookValue: 12000, depreciationStart: "2019-01-01", status: "ACTIVE" });
    ovenId = oven.body.id;
    expect(await linesOf(oven.body.acquisitionEntryId)).toEqual([
      { code: "1.1.1.1.01", debit: 0, credit: 12000 },
      { code: "1.2.1", debit: 12000, credit: 0 },
    ]);

    const furniture = await http()
      .post("/accounting/fixed-assets")
      .set(auth())
      .send({ companyId: SATAMONI, name: "تربيزات قديمة", assetAccountId: await idOf("1.2.2"), acquisitionDate: "2017-01-01", depreciationStart: "2019-01-01", cost: 6000, usefulLifeMonths: 24, openingAccumulated: 4500 });
    expect(furniture.status).toBe(201);
    expect(furniture.body).toMatchObject({ acquisitionEntryId: null, accumulated: 4500, bookValue: 1500, monthlyDepreciation: 250 });
    furnitureId = furniture.body.id;

    const bad = await http().post("/accounting/fixed-assets").set(auth()).send({ companyId: SATAMONI, name: "غلط", assetAccountId: await idOf("6.8.1"), acquisitionDate: "2019-01-01", cost: 100, usefulLifeMonths: 12 });
    expect(bad.status).toBe(400);
  });

  test("إهلاك الشهر: معاينة ثم ترحيل بقيد لكل فرع، ومايترحّلش مرتين ولا يتعكس من زرار العكس", async () => {
    const p = await preview("2019-01");
    expect(p.status).toBe(200);
    expect(p.body.blockers).toEqual([]);
    expect(p.body.total).toBe(1250);
    expect(p.body.entryDate).toBe("2019-01-31");

    const res = await run("2019-01");
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ total: 1250, assets: 2 });
    expect(res.body.entryIds).toHaveLength(2);
    const ovenEntry = await db.select().from(journalEntries).where(eq(journalEntries.id, res.body.entryIds[0]));
    expect(ovenEntry[0].source_type).toBe("depreciation");

    expect((await run("2019-01")).status).toBe(409);
    expect((await http().post(`/accounting/journal-entries/${res.body.entryIds[0]}/reverse`).set(auth()).send({ reason: "تجربة" })).status).toBe(409);
    expect((await asset(ovenId)).bookValue).toBe(11000);
  });

  test("الشهور المتفوتة بتتحسب مرة واحدة، وإلغاء الإهلاك للأحدث بس", async () => {
    const p = await preview("2019-03");
    const line = (id: string) => p.body.lines.find((l: { assetId: string }) => l.assetId === id);
    expect(line(ovenId)).toMatchObject({ months: 2, amount: 2000 });
    expect(line(furnitureId)).toMatchObject({ months: 2, amount: 500 });
    expect((await run("2019-03")).status).toBe(201);

    expect((await undo("2019-01")).status).toBe(409);
    const undone = await undo("2019-03");
    expect(undone.status).toBe(201);
    expect((await asset(ovenId)).accumulated).toBe(1000);
    expect((await run("2019-03")).status).toBe(201);
    expect((await asset(ovenId)).accumulated).toBe(3000);
    expect((await asset(furnitureId)).remaining).toBe(750);
  });

  test("بيع الأصل بيقفل حسابه ومجمع إهلاكه والفرق ربح، وبعدها مينفعش يتمسح ولا يتلغي إهلاكه", async () => {
    const sold = await http()
      .post(`/accounting/fixed-assets/${ovenId}/dispose`)
      .set(auth())
      .send({ companyId: SATAMONI, disposalDate: "2019-04-20", proceeds: 9500, proceedsAccountId: await idOf("1.1.1.1.01") });
    expect(sold.status).toBe(201);
    expect(sold.body).toMatchObject({ status: "DISPOSED", disposalProceeds: 9500 });
    expect(await linesOf(sold.body.disposalEntryId)).toEqual([
      { code: "1.1.1.1.01", debit: 9500, credit: 0 },
      { code: "1.2.1", debit: 0, credit: 12000 },
      { code: "1.2.9", debit: 3000, credit: 0 },
      { code: "4.4.3", debit: 0, credit: 500 },
    ]);
    expect((await undo("2019-03")).status).toBe(409);
    expect((await http().delete(`/accounting/fixed-assets/${ovenId}?companyId=${SATAMONI}`).set(auth())).status).toBe(409);
    expect((await http().delete(`/accounting/fixed-assets/${furnitureId}?companyId=${SATAMONI}`).set(auth())).status).toBe(409);
  });

  test("مسح أصل اتسجّل غلط بيعكس قيد شرائه", async () => {
    const wrong = await http()
      .post("/accounting/fixed-assets")
      .set(auth())
      .send({ companyId: SATAMONI, name: "كاميرا", assetAccountId: await idOf("1.2.3"), acquisitionDate: "2019-05-01", cost: 800, usefulLifeMonths: 36, paymentAccountId: await idOf("1.1.1.1.01") });
    expect(wrong.status).toBe(201);
    expect((await http().delete(`/accounting/fixed-assets/${wrong.body.id}?companyId=${SATAMONI}`).set(auth())).status).toBe(200);
    const [entry] = await db.select().from(journalEntries).where(eq(journalEntries.id, wrong.body.acquisitionEntryId));
    expect(entry.status).toBe("REVERSED");
  });

  test("قائمة التدفقات النقدية: تشغيلي واستثماري وتمويلي، والافتتاحي + الصافي = الختامي", async () => {
    await manual("2019-02-10", "1.1.1.1.01", "4.1.2", 5000); // مبيعات
    await manual("2019-02-11", "1.1.1.1.01", "3.1", 2000); // زيادة رأس مال
    await manual("2019-02-12", "6.5.1", "1.1.1.1.01", 300); // صيانة
    await manual("2019-02-13", "1.1.1.1.02", "1.1.1.1.01", 700); // تحويل بين خزنتين - مايظهرش

    const res = await http().get(`/accounting/reports/cash-flow?companyId=${SATAMONI}&from=2019-01-01&to=2019-12-31`).set(auth());
    expect(res.status).toBe(200);
    const section = (k: string) => res.body.sections.find((s: { key: string }) => s.key === k);
    const line = (k: string, code: string) => section(k).lines.find((l: { code: string }) => l.code === code);
    expect(line("operating", "4.1.2")).toMatchObject({ inflow: 5000, outflow: 0 });
    expect(line("operating", "6.5.1")).toMatchObject({ inflow: 0, outflow: 300 });
    expect(line("financing", "3.1")).toMatchObject({ inflow: 2000 });
    // شراء الفرن 12000 والكاميرا 800 (عكسها بتاريخ النهارده برّه الفترة)، وبيع الفرن 9500 - كله استثماري حتى ربح البيع
    expect(section("investing").net).toBe(-12000 - 800 + 9500);
    expect(line("investing", "4.4.3")).toMatchObject({ inflow: 380 });
    expect(section("operating").lines.some((l: { code: string }) => l.code === "1.1.1.1.02")).toBe(false);
    expect(res.body.unclassified).toBe(0);
    expect(res.body.roundingDifference).toBe(0);
    expect(res.body.closing - res.body.opening).toBeCloseTo(res.body.netChange, 2);
    expect(res.body.netChange).toBe(5000 + 2000 - 300 - 12000 - 800 + 9500);
  });
});
