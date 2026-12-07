import * as fs from "node:fs";
import * as path from "node:path";
import { and, eq, ilike, inArray, isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { accounts, companyPostingAccounts } from "../../../accounting/infrastructure/persistence/accounting.tables";
import { branches } from "../../../branches/infrastructure/persistence/branches.tables";
import { companies } from "../persistence/companies.tables";
import type { AccountType } from "../../../accounting/domain/account.aggregate";
import { isPostingRole, type PostingRole } from "../../../accounting/domain/posting-role";

export const CHARTS_FOLDER = path.resolve(__dirname, "../../../../../seed/charts");

export interface ChartRow {
  code: string;
  nameAr: string;
  nameEn: string;
  normalBalance: "DEBIT" | "CREDIT";
  isPostable: boolean;
  isActive: boolean;
  accountType: AccountType;
  parentCode: string | null;
  description: string | null;
  increasesWhen: string | null;
  decreasesWhen: string | null;
  example: string | null;
}

export interface PostingDefault {
  role: PostingRole;
  auto: boolean;
  code?: string;
  branches?: { match: string; code: string }[];
}

const ACCOUNT_TYPE_BY_ROOT: Record<string, AccountType> = {
  "1": "ASSET",
  "2": "LIABILITY",
  "3": "EQUITY",
  "4": "REVENUE",
  "5": "COGS",
  "6": "EXPENSE",
};

export function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else current += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      cells.push(current);
      current = "";
    } else current += ch;
  }
  cells.push(current);
  return cells.map((c) => c.trim());
}

export function parseChart(csv: string): ChartRow[] {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const [header, ...body] = lines;
  const columns = parseCsvLine(header);
  const at = (name: string) => {
    const index = columns.indexOf(name);
    if (index < 0) throw new Error(`chart CSV is missing the ${name} column`);
    return index;
  };
  const [code, nameAr, nameEn, nature, type, active] = ["code", "name_ar", "name_en", "nature", "type", "active"].map(at);
  // Optional plain-language guide columns.
  const optional = (name: string) => columns.indexOf(name);
  const [description, increasesWhen, decreasesWhen, example] = ["description", "increases_when", "decreases_when", "example"].map(optional);
  const text = (cells: string[], index: number) => (index >= 0 && cells[index] ? cells[index] : null);
  const rows = body.map((line) => {
    const cells = parseCsvLine(line);
    const accountCode = cells[code];
    const accountType = ACCOUNT_TYPE_BY_ROOT[accountCode.split(".")[0]];
    if (!accountType) throw new Error(`chart account ${accountCode} has no known root`);
    const segments = accountCode.split(".");
    return {
      code: accountCode,
      nameAr: cells[nameAr],
      nameEn: cells[nameEn],
      normalBalance: cells[nature] === "دائن" ? "CREDIT" : "DEBIT",
      isPostable: cells[type] === "تفصيلي",
      isActive: (cells[active] ?? "yes").toLowerCase() !== "no",
      accountType,
      parentCode: segments.length > 1 ? segments.slice(0, -1).join(".") : null,
      description: text(cells, description),
      increasesWhen: text(cells, increasesWhen),
      decreasesWhen: text(cells, decreasesWhen),
      example: text(cells, example),
    } satisfies ChartRow;
  });
  const codes = new Set(rows.map((r) => r.code));
  for (const row of rows) {
    if (row.parentCode && !codes.has(row.parentCode)) throw new Error(`chart account ${row.code} has no parent ${row.parentCode}`);
  }
  return rows;
}

export function loadChart(companyCode: string, folder = CHARTS_FOLDER): ChartRow[] {
  return parseChart(fs.readFileSync(path.join(folder, `${companyCode}.csv`), "utf8"));
}

export function loadPostingDefaults(folder = CHARTS_FOLDER): Record<string, PostingDefault[]> {
  const raw = JSON.parse(fs.readFileSync(path.join(folder, "posting-defaults.json"), "utf8")) as Record<string, PostingDefault[]>;
  for (const [company, defaults] of Object.entries(raw)) {
    for (const d of defaults) if (!isPostingRole(d.role)) throw new Error(`posting-defaults.json: unknown role ${d.role} for ${company}`);
  }
  return raw;
}

type AnyDb = NodePgDatabase<any>;

export async function seedCompanyChart(db: AnyDb, companyId: string, rows: ChartRow[]): Promise<number> {
  const existing = await db
    .select({ id: accounts.id, code: accounts.code, description: accounts.description })
    .from(accounts)
    .where(eq(accounts.company_id, companyId));
  const idByCode = new Map(existing.map((a) => [a.code, a.id]));
  const unexplained = new Set(existing.filter((a) => a.description === null).map((a) => a.code));
  let inserted = 0;
  for (const row of rows) {
    if (idByCode.has(row.code)) {
      // Fill the guide once for accounts seeded before it existed; never overwrite what the accountant wrote.
      if (unexplained.has(row.code) && row.description) {
        await db
          .update(accounts)
          .set({ description: row.description, increases_when: row.increasesWhen, decreases_when: row.decreasesWhen, example: row.example })
          .where(eq(accounts.id, idByCode.get(row.code)!));
      }
      continue;
    }
    const [created] = await db
      .insert(accounts)
      .values({
        company_id: companyId,
        code: row.code,
        name: row.nameAr,
        name_en: row.nameEn,
        account_type: row.accountType,
        normal_balance: row.normalBalance,
        is_postable: row.isPostable,
        is_active: row.isActive,
        description: row.description,
        increases_when: row.increasesWhen,
        decreases_when: row.decreasesWhen,
        example: row.example,
        is_system_account: true,
        parent_account_id: row.parentCode ? (idByCode.get(row.parentCode) ?? null) : null,
      })
      .onConflictDoNothing()
      .returning({ id: accounts.id });
    if (created) {
      idByCode.set(row.code, created.id);
      inserted++;
    }
  }
  return inserted;
}

export async function applyPostingDefaults(
  db: AnyDb,
  companyId: string,
  defaults: PostingDefault[],
  options: { includeManual: boolean; updatedBy?: string | null }
): Promise<number> {
  const chart = await db.select({ id: accounts.id, code: accounts.code }).from(accounts).where(eq(accounts.company_id, companyId));
  const idByCode = new Map(chart.map((a) => [a.code, a.id]));
  let applied = 0;
  const upsert = async (role: PostingRole, accountId: string, branchId: string | null) => {
    const current = await db
      .select({ id: companyPostingAccounts.id })
      .from(companyPostingAccounts)
      .where(
        and(
          eq(companyPostingAccounts.company_id, companyId),
          eq(companyPostingAccounts.role, role),
          branchId ? eq(companyPostingAccounts.branch_id, branchId) : isNull(companyPostingAccounts.branch_id)
        )
      )
      .limit(1);
    if (current.length > 0) {
      if (!options.includeManual) return;
      await db
        .update(companyPostingAccounts)
        .set({ account_id: accountId, updated_by: options.updatedBy ?? null, updated_at: new Date() })
        .where(eq(companyPostingAccounts.id, current[0].id));
    } else {
      await db.insert(companyPostingAccounts).values({ company_id: companyId, role, branch_id: branchId, account_id: accountId, updated_by: options.updatedBy ?? null });
    }
    applied++;
  };
  for (const d of defaults) {
    if (!d.auto && !options.includeManual) continue;
    if (d.code) {
      const accountId = idByCode.get(d.code);
      if (accountId) await upsert(d.role, accountId, null);
    }
    for (const b of d.branches ?? []) {
      const accountId = idByCode.get(b.code);
      if (!accountId) continue;
      const matches = await db
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.company_id, companyId), ilike(branches.name, `%${b.match}%`)));
      if (matches.length === 1) await upsert(d.role, accountId, matches[0].id);
    }
  }
  return applied;
}

export async function seedCompanyCharts(db: AnyDb, folder = CHARTS_FOLDER): Promise<void> {
  const defaults = loadPostingDefaults(folder);
  const rows = await db.select({ id: companies.id, code: companies.code }).from(companies).where(inArray(companies.code, Object.keys(defaults)));
  for (const company of rows) {
    const chartFile = path.join(folder, `${company.code}.csv`);
    if (!fs.existsSync(chartFile)) continue;
    await seedCompanyChart(db, company.id, loadChart(company.code, folder));
    await applyPostingDefaults(db, company.id, defaults[company.code] ?? [], { includeManual: false });
  }
}
