import { Inject, Injectable } from "@nestjs/common";
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { branches } from "../../../branches/infrastructure/persistence/branches.tables";
import { computeAccountBalance } from "../../domain/accounting-reports";
import type { AccountType } from "../../domain/account.aggregate";
import { accounts, journalEntries, journalEntryLines } from "../../infrastructure/persistence/accounting.tables";
import { notYearEndClosing } from "../../infrastructure/persistence/closing-entries";

const round2 = (n: number) => Math.round(n * 100) / 100;
const pct = (part: number, whole: number) => (whole > 0 ? round2((part / whole) * 100) : null);

export type ProfitSection = "revenue" | "cogs" | "expense";

export interface BranchProfitColumn {
  /** null = مصروفات/إيرادات عامة مش متسجّلة على فرع (الإدارة، الرواتب المجمّعة...) */
  branchId: string | null;
  branchName: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  grossMarginPct: number | null;
  expenses: number;
  /** مساهمة الفرع قبل توزيع المصروفات العامة */
  contribution: number;
  allocatedOverhead: number;
  netProfit: number;
  netMarginPct: number | null;
}

export interface BranchProfitLine {
  accountId: string;
  code: string;
  name: string;
  section: ProfitSection;
  /** المبلغ لكل عمود بنفس ترتيب columns */
  amounts: number[];
  total: number;
}

export interface BranchProfitability {
  from: string;
  to: string;
  allocation: "revenue" | "none";
  columns: BranchProfitColumn[];
  total: BranchProfitColumn;
  lines: BranchProfitLine[];
}

// ربحية كل فرع من القيود المرحّلة: الإيراد - التكلفة = مجمل الربح، - مصروفات الفرع المباشرة = مساهمة الفرع.
// القيود اللي مالهاش فرع (مصروفات عامة) بتظهر في عمود لوحدها، واختياريًا بتتوزع على الفروع بنسبة إيرادها.
// قيود إقفال السنة مستبعدة عشان ماتصفّرش الأرباح.
@Injectable()
export class BranchProfitabilityService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async report(companyId: string, from: Date, to: Date, allocation: "revenue" | "none"): Promise<BranchProfitability> {
    const rows = await this.db
      .select({
        accountId: accounts.id,
        code: accounts.code,
        name: accounts.name,
        accountType: accounts.account_type,
        branchId: journalEntries.branch_id,
        debit: journalEntryLines.debit,
        credit: journalEntryLines.credit,
      })
      .from(journalEntryLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journal_entry_id))
      .innerJoin(accounts, eq(accounts.id, journalEntryLines.account_id))
      .where(
        and(
          inArray(journalEntries.status, ["POSTED", "REVERSED"]),
          eq(journalEntries.company_id, companyId),
          notYearEndClosing(),
          gte(journalEntries.entry_date, from),
          lte(journalEntries.entry_date, to),
          inArray(accounts.account_type, ["REVENUE", "COGS", "EXPENSE"])
        )
      );

    const branchRows = await this.db
      .select({ id: branches.id, name: branches.name })
      .from(branches)
      .where(eq(branches.company_id, companyId))
      .orderBy(branches.name);
    const columnKeys: (string | null)[] = branchRows.map((b) => b.id);
    const names = new Map<string | null, string>(branchRows.map((b) => [b.id, b.name]));
    // فرع من شركة تانية متسجّل على قيد الشركة دي (مش المفروض) - بيظهر بدل ما يختفي
    for (const r of rows) {
      if (r.branchId && !names.has(r.branchId)) {
        columnKeys.push(r.branchId);
        names.set(r.branchId, "فرع غير معروف");
      }
    }
    if (rows.some((r) => r.branchId === null)) columnKeys.push(null);
    names.set(null, "عام (من غير فرع)");
    const col = new Map(columnKeys.map((k, i) => [k, i]));

    const perAccount = new Map<string, { code: string; name: string; type: AccountType; debit: number[]; credit: number[] }>();
    for (const r of rows) {
      const a = perAccount.get(r.accountId) ?? {
        code: r.code,
        name: r.name,
        type: r.accountType as AccountType,
        debit: columnKeys.map(() => 0),
        credit: columnKeys.map(() => 0),
      };
      const i = col.get(r.branchId)!;
      a.debit[i] += Number(r.debit);
      a.credit[i] += Number(r.credit);
      perAccount.set(r.accountId, a);
    }

    const sectionOf = (t: AccountType): ProfitSection => (t === "REVENUE" ? "revenue" : t === "COGS" ? "cogs" : "expense");
    const lines: BranchProfitLine[] = [];
    for (const [accountId, a] of perAccount) {
      const amounts = columnKeys.map((_, i) => round2(computeAccountBalance(a.type, a.debit[i], a.credit[i])));
      const total = round2(amounts.reduce((s, x) => s + x, 0));
      if (amounts.every((x) => Math.abs(x) < 0.005)) continue;
      lines.push({ accountId, code: a.code, name: a.name, section: sectionOf(a.type), amounts, total });
    }
    const order: Record<ProfitSection, number> = { revenue: 0, cogs: 1, expense: 2 };
    lines.sort((x, y) => order[x.section] - order[y.section] || x.code.localeCompare(y.code, "en", { numeric: true }));

    const sumSection = (section: ProfitSection, i: number) => round2(lines.filter((l) => l.section === section).reduce((s, l) => s + l.amounts[i], 0));
    const columns: BranchProfitColumn[] = columnKeys.map((branchId, i) => {
      const revenue = sumSection("revenue", i);
      const cogs = sumSection("cogs", i);
      const expenses = sumSection("expense", i);
      return {
        branchId,
        branchName: names.get(branchId)!,
        revenue,
        cogs,
        grossProfit: round2(revenue - cogs),
        grossMarginPct: pct(revenue - cogs, revenue),
        expenses,
        contribution: round2(revenue - cogs - expenses),
        allocatedOverhead: 0,
        netProfit: round2(revenue - cogs - expenses),
        netMarginPct: pct(revenue - cogs - expenses, revenue),
      };
    });

    // توزيع صافي العام (مصروفات عامة ناقص أي إيراد عام) على الفروع بنسبة الإيراد، والفرق التقريبي على آخر فرع
    const general = columns.find((c) => c.branchId === null);
    const branchCols = columns.filter((c) => c.branchId !== null);
    const branchRevenue = branchCols.reduce((s, c) => s + Math.max(c.revenue, 0), 0);
    if (allocation === "revenue" && general && branchRevenue > 0 && Math.abs(general.netProfit) >= 0.005) {
      const overhead = -general.netProfit;
      let assigned = 0;
      const sharing = branchCols.filter((c) => c.revenue > 0);
      sharing.forEach((c, idx) => {
        const share = idx === sharing.length - 1 ? round2(overhead - assigned) : round2((overhead * c.revenue) / branchRevenue);
        assigned = round2(assigned + share);
        c.allocatedOverhead = share;
        c.netProfit = round2(c.contribution - share);
        c.netMarginPct = pct(c.netProfit, c.revenue);
      });
      general.allocatedOverhead = round2(-overhead);
      general.netProfit = 0;
      general.netMarginPct = null;
    }

    const totalOf = (k: keyof Pick<BranchProfitColumn, "revenue" | "cogs" | "expenses">) => round2(columns.reduce((s, c) => s + c[k], 0));
    const revenue = totalOf("revenue");
    const cogs = totalOf("cogs");
    const expenses = totalOf("expenses");
    const net = round2(revenue - cogs - expenses);
    const total: BranchProfitColumn = {
      branchId: null,
      branchName: "الإجمالي",
      revenue,
      cogs,
      grossProfit: round2(revenue - cogs),
      grossMarginPct: pct(revenue - cogs, revenue),
      expenses,
      contribution: net,
      allocatedOverhead: 0,
      netProfit: net,
      netMarginPct: pct(net, revenue),
    };

    return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), allocation, columns, total, lines };
  }
}
