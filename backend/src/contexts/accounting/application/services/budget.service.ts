import { Inject, Injectable } from "@nestjs/common";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { auditDetail } from "../../../../shared/audit/audit-context";
import { branches } from "../../../branches/infrastructure/persistence/branches.tables";
import { AccountingInputError } from "../../domain/errors";
import { accounts, budgetLines } from "../../infrastructure/persistence/accounting.tables";

const round2 = (n: number) => Math.round(n * 100) / 100;
const BUDGET_TYPES = ["REVENUE", "COGS", "EXPENSE"] as const;
type BudgetType = (typeof BUDGET_TYPES)[number];

export interface BudgetAccountRow {
  accountId: string;
  code: string;
  name: string;
  type: BudgetType;
  months: number[]; // 12
  total: number;
  /** الفعلي في السنة اللي قبلها شهر بشهر - عشان "انسخ من السنة اللي فاتت" */
  previousYearActual: number[];
}

export interface BudgetVsActualLine {
  accountId: string;
  code: string;
  name: string;
  budget: number;
  actual: number;
  /** موجب = في صالحنا (إيراد أكتر أو مصروف أقل من المخطط) */
  variance: number;
  /** نسبة التنفيذ الفعلي من الموازنة */
  percent: number | null;
}

export interface BudgetVsActualSection {
  type: BudgetType;
  label: string;
  lines: BudgetVsActualLine[];
  budget: number;
  actual: number;
  variance: number;
}

export interface BudgetVsActualReport {
  year: number;
  fromMonth: number;
  toMonth: number;
  branchId: string | null;
  sections: BudgetVsActualSection[];
  netProfit: { budget: number; actual: number; variance: number };
  hasBudget: boolean;
}

const SECTION_LABEL: Record<BudgetType, string> = { REVENUE: "الإيرادات", COGS: "تكلفة المبيعات", EXPENSE: "المصروفات" };

/** الفرق "في صالحنا": الإيراد الفعلي فوق المخطط كويس، والتكلفة/المصروف الفعلي تحت المخطط كويس */
export function favorableVariance(type: BudgetType, budget: number, actual: number): number {
  return round2(type === "REVENUE" ? actual - budget : budget - actual);
}

// الموازنة التقديرية: إدخال مبلغ شهري لكل حساب (للشركة كلها أو لفرع)، ومقارنتها بالفعلي من القيود.
@Injectable()
export class BudgetService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tx: TransactionService
  ) {}

  private async budgetAccounts(companyId: string) {
    return this.db
      .select({ id: accounts.id, code: accounts.code, name: accounts.name, type: accounts.account_type })
      .from(accounts)
      .where(and(eq(accounts.company_id, companyId), eq(accounts.is_postable, true), inArray(accounts.account_type, [...BUDGET_TYPES])))
      .orderBy(asc(accounts.code));
  }

  private async assertBranch(companyId: string, branchId: string | null) {
    if (!branchId) return;
    const [b] = await this.db.select({ companyId: branches.company_id }).from(branches).where(eq(branches.id, branchId)).limit(1);
    if (!b || b.companyId !== companyId) throw new AccountingInputError("الفرع مش تبع الشركة دي");
  }

  /** الفعلي لكل حساب شهر بشهر (موجب = في اتجاه طبيعة الحساب). branchId null = الشركة كلها. */
  private async actualsByMonth(companyId: string, year: number, branchId: string | null): Promise<Map<string, number[]>> {
    const res = await this.db.execute<{ account_id: string; m: number; type: string; amt: string }>(sql`
      select l.account_id, extract(month from je.entry_date)::int as m, a.account_type as type,
             sum(l.debit - l.credit) as amt
        from journal_entry_lines l
        join journal_entries je on je.id = l.journal_entry_id
        join accounts a on a.id = l.account_id
       where je.company_id = ${companyId}::uuid
         and je.status in ('POSTED', 'REVERSED')
         and je.source_type <> 'year_end_closing'
         and je.entry_date between ${`${year}-01-01`}::date and ${`${year}-12-31`}::date
         and a.account_type in ('REVENUE', 'COGS', 'EXPENSE')
         ${branchId ? sql`and je.branch_id = ${branchId}::uuid` : sql``}
       group by l.account_id, m, a.account_type`);
    const out = new Map<string, number[]>();
    for (const r of res.rows) {
      const arr = out.get(r.account_id) ?? Array<number>(12).fill(0);
      const v = Number(r.amt);
      arr[r.m - 1] = round2(r.type === "REVENUE" ? -v : v);
      out.set(r.account_id, arr);
    }
    return out;
  }

  /** مبالغ الموازنة لكل حساب شهر بشهر. branchId = undefined يعني اجمع كل الموازنات (عامة + كل الفروع). */
  private async budgetByMonth(companyId: string, year: number, branchId: string | null | undefined): Promise<Map<string, number[]>> {
    const where = [eq(budgetLines.company_id, companyId), eq(budgetLines.year, year)];
    if (branchId === null) where.push(isNull(budgetLines.branch_id));
    else if (branchId) where.push(eq(budgetLines.branch_id, branchId));
    const rows = await this.db
      .select({ accountId: budgetLines.account_id, month: budgetLines.month, amount: sql<string>`sum(${budgetLines.amount})` })
      .from(budgetLines)
      .where(and(...where))
      .groupBy(budgetLines.account_id, budgetLines.month);
    const out = new Map<string, number[]>();
    for (const r of rows) {
      const arr = out.get(r.accountId) ?? Array<number>(12).fill(0);
      arr[r.month - 1] = round2(Number(r.amount));
      out.set(r.accountId, arr);
    }
    return out;
  }

  async get(companyId: string, year: number, branchId: string | null): Promise<{ year: number; branchId: string | null; accounts: BudgetAccountRow[] }> {
    await this.assertBranch(companyId, branchId);
    const [accs, budget, prev] = await Promise.all([
      this.budgetAccounts(companyId),
      this.budgetByMonth(companyId, year, branchId),
      this.actualsByMonth(companyId, year - 1, branchId),
    ]);
    return {
      year,
      branchId,
      accounts: accs.map((a) => {
        const months = budget.get(a.id) ?? Array<number>(12).fill(0);
        return {
          accountId: a.id,
          code: a.code,
          name: a.name,
          type: a.type as BudgetType,
          months,
          total: round2(months.reduce((s, v) => s + v, 0)),
          previousYearActual: prev.get(a.id) ?? Array<number>(12).fill(0),
        };
      }),
    };
  }

  /** بيستبدل موازنة الحسابات المبعوتة بس (للسنة والفرع دول). صف كله أصفار = مسح موازنة الحساب. */
  async save(input: { companyId: string; year: number; branchId: string | null; lines: { accountId: string; months: number[] }[]; by: string | null }): Promise<{ saved: number }> {
    const { companyId, year, branchId } = input;
    await this.assertBranch(companyId, branchId);
    if (input.lines.length === 0) return { saved: 0 };
    const ids = [...new Set(input.lines.map((l) => l.accountId))];
    if (ids.length !== input.lines.length) throw new AccountingInputError("الحساب متكرر في الموازنة");
    const valid = await this.db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.company_id, companyId), eq(accounts.is_postable, true), inArray(accounts.account_type, [...BUDGET_TYPES]), inArray(accounts.id, ids)));
    if (valid.length !== ids.length) throw new AccountingInputError("فيه حساب مش إيراد/تكلفة/مصروف تفصيلي في دليل الشركة دي");
    for (const l of input.lines) {
      if (l.months.length !== 12) throw new AccountingInputError("لازم 12 شهر لكل حساب");
      if (l.months.some((v) => !Number.isFinite(v) || v < 0 || v > 1e11)) throw new AccountingInputError("مبالغ الموازنة لازم تكون أرقام موجبة");
    }

    return this.tx.run(async () => {
      await this.tx.advisoryLock(`budget:${companyId}:${year}:${branchId ?? "all"}`);
      await this.db
        .delete(budgetLines)
        .where(
          and(
            eq(budgetLines.company_id, companyId),
            eq(budgetLines.year, year),
            branchId ? eq(budgetLines.branch_id, branchId) : isNull(budgetLines.branch_id),
            inArray(budgetLines.account_id, ids)
          )
        );
      const rows = input.lines.flatMap((l) =>
        l.months
          .map((v, i) => ({ month: i + 1, amount: round2(v) }))
          .filter((x) => x.amount !== 0)
          .map((x) => ({ company_id: companyId, year, month: x.month, branch_id: branchId, account_id: l.accountId, amount: x.amount, updated_by: input.by }))
      );
      if (rows.length > 0) await this.db.insert(budgetLines).values(rows);
      auditDetail({ entityType: "budget_lines", entityId: `${companyId}:${year}:${branchId ?? "general"}`, after: { accounts: ids.length, cells: rows.length } });
      return { saved: rows.length };
    });
  }

  /**
   * مقارنة الموازنة بالفعلي. من غير فرع: كل الموازنات (العامة + الفروع) قصاد فعلي الشركة كلها.
   * مع فرع: موازنة الفرع ده بس قصاد قيود الفرع.
   */
  async vsActual(companyId: string, year: number, fromMonth: number, toMonth: number, branchId: string | null): Promise<BudgetVsActualReport> {
    if (fromMonth < 1 || toMonth > 12 || fromMonth > toMonth) throw new AccountingInputError("الشهور غلط");
    await this.assertBranch(companyId, branchId);
    const [accs, budget, actual] = await Promise.all([
      this.budgetAccounts(companyId),
      this.budgetByMonth(companyId, year, branchId ?? undefined),
      this.actualsByMonth(companyId, year, branchId),
    ]);
    const sum = (arr: number[] | undefined) => round2((arr ?? []).slice(fromMonth - 1, toMonth).reduce((s, v) => s + v, 0));

    const sections: BudgetVsActualSection[] = BUDGET_TYPES.map((type) => {
      const lines = accs
        .filter((a) => a.type === type)
        .map((a) => {
          const b = sum(budget.get(a.id));
          const act = sum(actual.get(a.id));
          return { accountId: a.id, code: a.code, name: a.name, budget: b, actual: act, variance: favorableVariance(type, b, act), percent: b !== 0 ? round2((act / b) * 100) : null };
        })
        .filter((l) => l.budget !== 0 || l.actual !== 0);
      const b = round2(lines.reduce((s, l) => s + l.budget, 0));
      const act = round2(lines.reduce((s, l) => s + l.actual, 0));
      return { type, label: SECTION_LABEL[type], lines, budget: b, actual: act, variance: favorableVariance(type, b, act) };
    });
    const get = (t: BudgetType) => sections.find((s) => s.type === t)!;
    const npBudget = round2(get("REVENUE").budget - get("COGS").budget - get("EXPENSE").budget);
    const npActual = round2(get("REVENUE").actual - get("COGS").actual - get("EXPENSE").actual);
    return {
      year,
      fromMonth,
      toMonth,
      branchId,
      sections,
      netProfit: { budget: npBudget, actual: npActual, variance: round2(npActual - npBudget) },
      hasBudget: budget.size > 0,
    };
  }
}
