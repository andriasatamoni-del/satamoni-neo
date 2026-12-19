import request from "supertest";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { auth, bootstrap, teardown, type World } from "../phase31/harness";
import { dbCause } from "../helpers/db";
import { SATAMONI_COMPANY_ID, VANDA_TRADE_COMPANY_ID } from "../../../src/contexts/companies/domain/company";
import { companies } from "../../../src/contexts/companies/infrastructure/persistence/companies.tables";
import { accounts, companyPostingAccounts, journalEntries, journalEntryLines } from "../../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { branches } from "../../../src/contexts/branches/infrastructure/persistence/branches.tables";
import { roles, rolePermissions, userRoles, users } from "../../../src/contexts/identity-access/infrastructure/persistence/identity-access.tables";
import { suppliers } from "../../../src/contexts/procurement/infrastructure/persistence/procurement.tables";
import { AccountingPostingService } from "../../../src/contexts/accounting/application/services/accounting-posting.service";
import { POSTING_ROLE } from "../../../src/contexts/accounting/domain/posting-role";
import { Branch } from "../../../src/contexts/branches/domain/branch.aggregate";
import { BranchRepository } from "../../../src/contexts/branches/infrastructure/persistence/branch.repository";
import { User } from "../../../src/contexts/identity-access/domain/user.aggregate";
import { UserRepository } from "../../../src/contexts/identity-access/infrastructure/persistence/user.repository";
import { BcryptPasswordHasher } from "../../../src/contexts/identity-access/infrastructure/security/bcrypt-password-hasher";
import { PERMISSION } from "../../../src/contexts/identity-access/domain/permission";

describe("multi-company foundation", () => {
  let w: World;
  let vandaBranchId: string;
  let branchAccountantToken: string;
  let branchAccountantId: string;
  const roleKey = `role_mc${Date.now().toString(16)}`;

  const accountId = async (companyId: string, code: string) =>
    (await w.db.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.company_id, companyId), eq(accounts.code, code))))[0].id;

  beforeAll(async () => {
    w = await bootstrap("mc");
    const vanda = Branch.register({ name: "المطبخ المركزي - جست", isCentralKitchen: true, companyId: VANDA_TRADE_COMPANY_ID });
    await new BranchRepository(w.db).save(vanda);
    vandaBranchId = vanda.id;

    await w.db.insert(roles).values({ key: roleKey, label: "محاسب فرع - جست", scope: "branch", full_access: false, sort_order: 999 });
    await w.db.insert(rolePermissions).values({ role: roleKey, permission_key: PERMISSION.ACCOUNTING_VIEW });
    const email = `branch-accountant-${roleKey}@mc.jest.test`;
    const user = User.register({ name: "محاسب فرع", email, passwordHash: await new BcryptPasswordHasher().hash("12345678"), roles: [roleKey], branchId: w.branchA });
    await new UserRepository(w.db).save(user);
    branchAccountantId = user.id;
    branchAccountantToken = (await request(w.http()).post("/auth/login").send({ email, password: "12345678" })).body.token;
  });

  afterAll(async () => {
    await w.db.delete(companyPostingAccounts).where(inArray(companyPostingAccounts.branch_id, [w.branchA, w.branchB, vandaBranchId]));
    await w.db.delete(suppliers).where(eq(suppliers.company_id, VANDA_TRADE_COMPANY_ID));
    await w.db.delete(userRoles).where(eq(userRoles.user_id, branchAccountantId));
    await w.db.delete(users).where(eq(users.id, branchAccountantId));
    await w.db.delete(rolePermissions).where(eq(rolePermissions.role, roleKey));
    await w.db.delete(roles).where(eq(roles.key, roleKey));
    await teardown(w);
    await w.db.delete(branches).where(eq(branches.id, vandaBranchId)).catch(() => undefined);
  });

  describe("migration backfill and seeded charts", () => {
    test("both legal companies exist, Satamoni is the default and Vanda Trade carries the 10% intercompany markup", async () => {
      const rows = await w.db.select().from(companies).where(inArray(companies.id, [SATAMONI_COMPANY_ID, VANDA_TRADE_COMPANY_ID]));
      const byId = new Map(rows.map((r) => [r.id, r]));
      expect(byId.get(SATAMONI_COMPANY_ID)).toMatchObject({ code: "satamoni", is_default: true, vat_registered: false });
      expect(byId.get(VANDA_TRADE_COMPANY_ID)).toMatchObject({ code: "vanda_trade", is_default: false, vat_registered: false });
      expect(Number(byId.get(VANDA_TRADE_COMPANY_ID)!.default_intercompany_markup_pct)).toBe(10);
    });

    test("rows created without a company belong to the default company (backfill target)", async () => {
      const [branch] = await w.db.select({ company_id: branches.company_id }).from(branches).where(eq(branches.id, w.branchA));
      expect(branch.company_id).toBe(SATAMONI_COMPANY_ID);
      const [legacyCash] = await w.db.select({ company_id: accounts.company_id }).from(accounts).where(eq(accounts.id, w.accountIds["1100"]));
      expect(legacyCash.company_id).toBe(SATAMONI_COMPANY_ID);
    });

    test("each company has its own chart: groups are not postable, inactive accounts are seeded inactive, opening balance equity exists", async () => {
      const chart = async (companyId: string) => w.db.select().from(accounts).where(eq(accounts.company_id, companyId));
      const satamoni = new Map((await chart(SATAMONI_COMPANY_ID)).map((a) => [a.code, a]));
      const vanda = new Map((await chart(VANDA_TRADE_COMPANY_ID)).map((a) => [a.code, a]));
      expect(satamoni.get("1.1.1.1")).toMatchObject({ is_postable: false, account_type: "ASSET" });
      expect(satamoni.get("1.1.1.1.01")).toMatchObject({ is_postable: true, normal_balance: "DEBIT", name: "صندوق فرع محرم بك" });
      expect(satamoni.get("4.1.4")).toMatchObject({ is_active: false });
      expect(satamoni.get("1.2.9")).toMatchObject({ normal_balance: "CREDIT", account_type: "ASSET" });
      expect(satamoni.get("3.5")).toMatchObject({ is_postable: true, account_type: "EQUITY" });
      expect(vanda.get("3.5")).toMatchObject({ is_postable: true, account_type: "EQUITY" });
      expect(vanda.get("6.10")).toMatchObject({ is_postable: true, account_type: "EXPENSE" });
      expect(satamoni.get("1.1.1.1.01")!.parent_account_id).toBe(satamoni.get("1.1.1.1")!.id);
      expect(vanda.get("1.1.1.1")!.name).toBe("الخزينة الرئيسية للمخزن");
    });

    test("Satamoni's legacy posting roles stay unmapped (they keep posting to the legacy accounts); Vanda Trade is fully mapped", async () => {
      const companyLevel = (companyId: string, role: string) =>
        w.db
          .select({ id: companyPostingAccounts.id })
          .from(companyPostingAccounts)
          .where(and(eq(companyPostingAccounts.company_id, companyId), eq(companyPostingAccounts.role, role), isNull(companyPostingAccounts.branch_id)));
      expect(await companyLevel(SATAMONI_COMPANY_ID, POSTING_ROLE.CASH)).toHaveLength(0);
      expect(await companyLevel(SATAMONI_COMPANY_ID, POSTING_ROLE.DELIVERY_FEE_REVENUE)).toHaveLength(1);
      expect(await companyLevel(VANDA_TRADE_COMPANY_ID, POSTING_ROLE.CASH)).toHaveLength(1);
      expect(await companyLevel(VANDA_TRADE_COMPANY_ID, POSTING_ROLE.SUPPLIER_PAYABLE)).toHaveLength(1);
    });
  });

  describe("posting-account resolution per company", () => {
    test("the same role resolves to each company's own account, derived from the location", async () => {
      const posting = w.app.get(AccountingPostingService);
      const satamoni = await posting.requireAccounts([POSTING_ROLE.CASH, POSTING_ROLE.SALES_REVENUE], { branchId: w.branchA }, "test", "1");
      expect(satamoni!.companyId).toBe(SATAMONI_COMPANY_ID);
      expect(satamoni![POSTING_ROLE.CASH].code).toBe("1100");
      expect(satamoni![POSTING_ROLE.SALES_REVENUE].code).toBe("4100");

      const vanda = await posting.requireAccounts([POSTING_ROLE.CASH, POSTING_ROLE.SALES_REVENUE, POSTING_ROLE.COGS], { branchId: vandaBranchId }, "test", "2");
      expect(vanda!.companyId).toBe(VANDA_TRADE_COMPANY_ID);
      expect(vanda![POSTING_ROLE.CASH].code).toBe("1.1.1.1");
      expect(vanda![POSTING_ROLE.SALES_REVENUE].code).toBe("4.2");
      expect(vanda![POSTING_ROLE.COGS].code).toBe("5.1");
    });

    test("a branch-level mapping wins over the company-level one; other branches keep the fallback; group accounts are refused", async () => {
      const posting = w.app.get(AccountingPostingService);
      const moharamCash = await accountId(SATAMONI_COMPANY_ID, "1.1.1.1.01");
      const set = await request(w.http())
        .put("/accounting/posting-accounts")
        .set(auth(w.tokens.admin))
        .send({ companyId: SATAMONI_COMPANY_ID, role: POSTING_ROLE.CASH, branchId: w.branchA, accountId: moharamCash });
      expect(set.status).toBe(200);
      expect((await posting.resolveAccount(POSTING_ROLE.CASH, { branchId: w.branchA }))!.code).toBe("1.1.1.1.01");
      expect((await posting.resolveAccount(POSTING_ROLE.CASH, { branchId: w.branchB }))!.code).toBe("1100");

      const group = await request(w.http())
        .put("/accounting/posting-accounts")
        .set(auth(w.tokens.admin))
        .send({ companyId: SATAMONI_COMPANY_ID, role: POSTING_ROLE.CASH, accountId: await accountId(SATAMONI_COMPANY_ID, "1.1.1.1") });
      expect(group.status).toBe(400);
      const foreign = await request(w.http())
        .put("/accounting/posting-accounts")
        .set(auth(w.tokens.admin))
        .send({ companyId: SATAMONI_COMPANY_ID, role: POSTING_ROLE.CASH, accountId: await accountId(VANDA_TRADE_COMPANY_ID, "1.1.1.1") });
      expect(foreign.status).toBe(400);

      const cleared = await request(w.http())
        .delete("/accounting/posting-accounts")
        .query({ companyId: SATAMONI_COMPANY_ID, role: POSTING_ROLE.CASH, branchId: w.branchA })
        .set(auth(w.tokens.admin));
      expect(cleared.status).toBe(200);
      expect((await posting.resolveAccount(POSTING_ROLE.CASH, { branchId: w.branchA }))!.code).toBe("1100");
    });

    test("readiness reports Vanda Trade's posting accounts as fully configured", async () => {
      const shift = await request(w.http()).get("/accounting/readiness").query({ companyId: VANDA_TRADE_COMPANY_ID }).set(auth(w.tokens.accountant));
      expect(shift.status).toBe(200);
      expect(shift.body.ready).toBe(true);
      expect(shift.body.accounts.every((a: { companyId: string }) => a.companyId === VANDA_TRADE_COMPANY_ID)).toBe(true);
    });

    test("the database refuses a journal line on another company's account or on a group account", async () => {
      const entryId = randomUUID();
      await w.db.insert(journalEntries).values({ id: entryId, entry_date: new Date("2026-11-30T00:00:00Z"), source_type: "manual", status: "DRAFT", company_id: VANDA_TRADE_COMPANY_ID });
      await expect(
        dbCause(w.db.insert(journalEntryLines).values({ journal_entry_id: entryId, account_id: w.accountIds["1100"], debit: 1, credit: 0 }))
      ).rejects.toThrow(/شركة تانية/);
      await expect(
        dbCause(w.db.insert(journalEntryLines).values({ journal_entry_id: entryId, account_id: await accountId(VANDA_TRADE_COMPANY_ID, "1.1.1"), debit: 1, credit: 0 }))
      ).rejects.toThrow(/تجميعي/);
      await expect(
        dbCause(w.db.insert(journalEntries).values({ entry_date: new Date("2026-11-30T00:00:00Z"), source_type: "manual", status: "DRAFT", branch_id: w.branchA, company_id: VANDA_TRADE_COMPANY_ID }))
      ).rejects.toThrow(/شركة/);
      await w.db.delete(journalEntries).where(eq(journalEntries.id, entryId));
    });
  });

  describe("journals and reports per company", () => {
    let vandaEntryId: string;
    let satamoniEntryId: string;

    beforeAll(async () => {
      const manual = async (companyId: string, debitCode: string, creditCode: string, amount: number) => {
        const res = await request(w.http())
          .post("/accounting/journal-entries")
          .set(auth(w.tokens.admin))
          .send({
            companyId,
            entryDate: "2026-11-30",
            description: "قيد افتتاحي - جست",
            lines: [
              { accountId: await accountId(companyId, debitCode), debit: amount, credit: 0 },
              { accountId: await accountId(companyId, creditCode), debit: 0, credit: amount },
            ],
          });
        expect(res.status).toBe(201);
        expect(res.body.companyId).toBe(companyId);
        const posted = await request(w.http()).post(`/accounting/journal-entries/${res.body.id}/post`).set(auth(w.tokens.admin));
        expect(posted.status).toBe(201);
        return res.body.id as string;
      };
      vandaEntryId = await manual(VANDA_TRADE_COMPANY_ID, "1.1.1.1", "3.5", 7000);
      satamoniEntryId = await manual(SATAMONI_COMPANY_ID, "1.1.1.1.02", "3.5", 300);
    });

    test("a manual journal can not mix in another company's account", async () => {
      const res = await request(w.http())
        .post("/accounting/journal-entries")
        .set(auth(w.tokens.admin))
        .send({
          companyId: VANDA_TRADE_COMPANY_ID,
          lines: [
            { accountId: await accountId(VANDA_TRADE_COMPANY_ID, "1.1.1.1"), debit: 5, credit: 0 },
            { accountId: w.accountIds["4100"], debit: 0, credit: 5 },
          ],
        });
      expect(res.status).toBe(404);
    });

    test("trial balance and income statement are per company; the group view says it is not consolidated", async () => {
      const tb = async (companyId?: string) =>
        (await request(w.http()).get("/accounting/reports/trial-balance").query({ asOf: "2026-12-31", ...(companyId ? { companyId } : {}) }).set(auth(w.tokens.accountant))).body;
      const vanda = await tb(VANDA_TRADE_COMPANY_ID);
      const satamoni = await tb(SATAMONI_COMPANY_ID);
      const group = await tb();
      const codes = (r: { rows: { code: string }[] }) => r.rows.map((x) => x.code);
      expect(vanda.companyId).toBe(VANDA_TRADE_COMPANY_ID);
      expect(codes(vanda)).toEqual(expect.arrayContaining(["1.1.1.1", "3.5"]));
      expect(codes(vanda)).not.toContain("1.1.1.1.02");
      expect(codes(satamoni)).toContain("1.1.1.1.02");
      expect(codes(satamoni)).not.toContain("1.1.1.1");
      expect(vanda.totalDebit).toBe(vanda.totalCredit);
      expect(satamoni.totalDebit).toBe(satamoni.totalCredit);
      expect(group.companyId).toBeNull();
      expect(group.consolidated).toBe(false);
      expect(group.totalDebit).toBeCloseTo(vanda.totalDebit + satamoni.totalDebit, 2);

      const is = await request(w.http()).get("/accounting/reports/income-statement").query({ from: "2026-11-01", to: "2026-11-30", companyId: VANDA_TRADE_COMPANY_ID }).set(auth(w.tokens.accountant));
      expect(is.status).toBe(200);
      expect(is.body.companyId).toBe(VANDA_TRADE_COMPANY_ID);
      expect(is.body.consolidated).toBe(false);
    });

    test("the journal list filters by company", async () => {
      const list = async (companyId: string) =>
        ((await request(w.http()).get("/accounting/journal-entries").query({ companyId, sourceType: "manual" }).set(auth(w.tokens.accountant))).body as { id: string }[]).map((e) => e.id);
      expect(await list(VANDA_TRADE_COMPANY_ID)).toContain(vandaEntryId);
      expect(await list(VANDA_TRADE_COMPANY_ID)).not.toContain(satamoniEntryId);
      expect(await list(SATAMONI_COMPANY_ID)).toContain(satamoniEntryId);
    });

    describe("a branch user of Satamoni", () => {
      test("sees only Satamoni in the company switcher", async () => {
        const res = await request(w.http()).get("/companies").set(auth(branchAccountantToken));
        expect(res.status).toBe(200);
        expect(res.body.map((c: { id: string }) => c.id)).toEqual([SATAMONI_COMPANY_ID]);
        const admin = await request(w.http()).get("/companies").set(auth(w.tokens.admin));
        expect(admin.body.map((c: { id: string }) => c.id)).toEqual(expect.arrayContaining([SATAMONI_COMPANY_ID, VANDA_TRADE_COMPANY_ID]));
      });

      test("can not read Vanda Trade's journals, trial balance, chart or readiness", async () => {
        for (const path of ["/accounting/journal-entries", "/accounting/reports/trial-balance", "/accounting/accounts", "/accounting/readiness"]) {
          const res = await request(w.http()).get(path).query({ companyId: VANDA_TRADE_COMPANY_ID }).set(auth(branchAccountantToken));
          expect(res.status).toBe(403);
        }
        const own = await request(w.http()).get("/accounting/journal-entries").set(auth(branchAccountantToken));
        expect(own.status).toBe(200);
        expect(own.body.map((e: { id: string }) => e.id)).not.toContain(vandaEntryId);
        const chart = await request(w.http()).get("/accounting/accounts").set(auth(branchAccountantToken));
        expect(chart.body.every((a: { companyId: string }) => a.companyId === SATAMONI_COMPANY_ID)).toBe(true);
      });

      test("can not see Vanda Trade's suppliers or treasuries", async () => {
        const created = await request(w.http())
          .post("/procurement/suppliers")
          .set(auth(w.tokens.admin))
          .send({ name: "مورد خامات فاندا - جست", companyId: VANDA_TRADE_COMPANY_ID });
        expect(created.status).toBe(201);
        expect(created.body.companyId).toBe(VANDA_TRADE_COMPANY_ID);
        const seen = await request(w.http()).get("/procurement/suppliers").set(auth(w.tokens.managerA));
        expect(seen.status).toBe(200);
        expect(seen.body.map((s: { id: string }) => s.id)).not.toContain(created.body.id);
        expect((await request(w.http()).get("/procurement/suppliers").query({ companyId: VANDA_TRADE_COMPANY_ID }).set(auth(w.tokens.managerA))).status).toBe(403);
        expect((await request(w.http()).get("/treasuries").query({ companyId: VANDA_TRADE_COMPANY_ID }).set(auth(w.tokens.managerA))).status).toBe(403);
      });
    });
  });

  test("company settings are editable by an admin and validated", async () => {
    const ok = await request(w.http()).patch(`/companies/${VANDA_TRADE_COMPANY_ID}`).set(auth(w.tokens.admin)).send({ taxRegistrationNumber: "123-456-789", defaultIntercompanyMarkupPct: 12 });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ taxRegistrationNumber: "123-456-789", defaultIntercompanyMarkupPct: 12 });
    expect((await request(w.http()).patch(`/companies/${VANDA_TRADE_COMPANY_ID}`).set(auth(w.tokens.admin)).send({ defaultIntercompanyMarkupPct: 150 })).status).toBe(400);
    expect((await request(w.http()).patch(`/companies/${VANDA_TRADE_COMPANY_ID}`).set(auth(w.tokens.managerA)).send({ legalName: "x" })).status).toBe(403);
    await w.db.update(companies).set({ tax_registration_number: null, default_intercompany_markup_pct: 10 }).where(eq(companies.id, VANDA_TRADE_COMPANY_ID));
  });
});
