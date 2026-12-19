import { Inject, Injectable } from "@nestjs/common";
import { and, asc, eq, sql } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { auditDetail } from "../../../../shared/audit/audit-context";
import { AccountingConflictError, AccountingInputError } from "../../domain/errors";
import { costCenters } from "../../infrastructure/persistence/accounting.tables";

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface CostCenterView {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  notes: string | null;
  branchId: string | null;
  branchName: string | null;
  linesCount: number;
}

export interface CostCenterReportRow {
  costCenterId: string | null;
  code: string | null;
  name: string;
  revenue: number;
  cogs: number;
  expenses: number;
  net: number;
  accounts: { accountId: string; code: string; name: string; accountType: string; amount: number }[];
}

// مراكز التكلفة: علامة على سطر القيد. التقرير بيجمع الإيرادات والتكاليف والمصروفات لكل مركز في فترة.
@Injectable()
export class CostCenterService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async list(companyId: string): Promise<CostCenterView[]> {
    const res = await this.db.execute<{
      id: string; code: string; name: string; is_active: boolean; notes: string | null; branch_id: string | null; branch_name: string | null; n: string;
    }>(sql`
      select c.id, c.code, c.name, c.is_active, c.notes, c.branch_id, b.name as branch_name,
             (select count(*) from journal_entry_lines l where l.cost_center_id = c.id) as n
        from cost_centers c left join branches b on b.id = c.branch_id
       where c.company_id = ${companyId}::uuid order by c.code`);
    return res.rows.map((r) => ({
      id: r.id, code: r.code, name: r.name, isActive: r.is_active, notes: r.notes,
      branchId: r.branch_id, branchName: r.branch_name, linesCount: Number(r.n),
    }));
  }

  async isUsable(companyId: string, id: string): Promise<boolean> {
    const [c] = await this.db.select({ companyId: costCenters.company_id, active: costCenters.is_active }).from(costCenters).where(eq(costCenters.id, id)).limit(1);
    return !!c && c.companyId === companyId && c.active;
  }

  private clean(input: { code: string; name: string }) {
    const code = input.code.trim();
    const name = input.name.trim();
    if (!code) throw new AccountingInputError("كود مركز التكلفة مطلوب");
    if (!name) throw new AccountingInputError("اسم مركز التكلفة مطلوب");
    return { code, name };
  }

  private async assertCodeFree(companyId: string, code: string, exceptId?: string) {
    const [dup] = await this.db
      .select({ id: costCenters.id })
      .from(costCenters)
      .where(and(eq(costCenters.company_id, companyId), eq(costCenters.code, code)))
      .limit(1);
    if (dup && dup.id !== exceptId) throw new AccountingConflictError(`الكود ${code} مستخدم لمركز تاني`);
  }

  /** الفرع لازم يكون تبع الشركة ومش مربوط بمركز تاني (كل فرع ليه مركز واحد بس) */
  private async assertBranchFree(companyId: string, branchId: string | null | undefined, exceptId?: string) {
    if (!branchId) return;
    const res = await this.db.execute<{ company_id: string; name: string }>(sql`select company_id, name from branches where id = ${branchId}::uuid`);
    const b = res.rows[0];
    if (!b || b.company_id !== companyId) throw new AccountingInputError("الفرع مش تبع الشركة دي");
    const [dup] = await this.db.select({ id: costCenters.id, code: costCenters.code }).from(costCenters).where(eq(costCenters.branch_id, branchId)).limit(1);
    if (dup && dup.id !== exceptId) throw new AccountingConflictError(`فرع ${b.name} مربوط بالفعل بمركز ${dup.code}`);
  }

  async create(
    companyId: string,
    input: { code: string; name: string; notes?: string | null; branchId?: string | null },
    by: string | null,
  ): Promise<CostCenterView> {
    const { code, name } = this.clean(input);
    await this.assertCodeFree(companyId, code);
    await this.assertBranchFree(companyId, input.branchId);
    const [row] = await this.db
      .insert(costCenters)
      .values({ company_id: companyId, code, name, branch_id: input.branchId || null, notes: input.notes?.trim() || null, created_by: by })
      .returning({ id: costCenters.id });
    auditDetail({ entityType: "cost_centers", entityId: row.id, after: { code, name } });
    return (await this.list(companyId)).find((c) => c.id === row.id)!;
  }

  /** يعمل مركز تكلفة لكل فرع لسه مالوش مركز (الكود BR-1، BR-2 …) */
  async createForBranches(companyId: string, by: string | null): Promise<{ created: number; centers: CostCenterView[] }> {
    const res = await this.db.execute<{ id: string; name: string }>(sql`
      select b.id, b.name from branches b
       where b.company_id = ${companyId}::uuid
         and not exists (select 1 from cost_centers c where c.branch_id = b.id)
       order by b.name`);
    const codes = new Set((await this.db.select({ code: costCenters.code }).from(costCenters).where(eq(costCenters.company_id, companyId))).map((c) => c.code));
    let n = 0;
    for (const b of res.rows) {
      let code = "";
      do code = `BR-${++n}`;
      while (codes.has(code));
      codes.add(code);
      await this.create(companyId, { code, name: b.name, branchId: b.id }, by);
    }
    return { created: res.rows.length, centers: await this.list(companyId) };
  }

  async update(
    companyId: string,
    id: string,
    input: { code: string; name: string; isActive?: boolean; notes?: string | null; branchId?: string | null },
  ): Promise<CostCenterView> {
    const { code, name } = this.clean(input);
    const [cur] = await this.db.select().from(costCenters).where(and(eq(costCenters.id, id), eq(costCenters.company_id, companyId))).limit(1);
    if (!cur) throw new AccountingInputError("مركز التكلفة مش موجود");
    await this.assertCodeFree(companyId, code, id);
    const branchId = input.branchId === undefined ? cur.branch_id : input.branchId || null;
    await this.assertBranchFree(companyId, branchId, id);
    await this.db
      .update(costCenters)
      .set({ code, name, branch_id: branchId, is_active: input.isActive ?? cur.is_active, notes: input.notes === undefined ? cur.notes : input.notes?.trim() || null })
      .where(eq(costCenters.id, id));
    auditDetail({ entityType: "cost_centers", entityId: id, before: { code: cur.code, name: cur.name, active: cur.is_active }, after: { code, name, active: input.isActive } });
    return (await this.list(companyId)).find((c) => c.id === id)!;
  }

  /**
   * ربحية كل مركز تكلفة: الإيراد - تكلفة المبيعات - المصروفات.
   * السطر اللي عليه مركز صريح بيتحسب عليه؛ غير كده لو القيد تبع فرع مربوط بمركز بيتحسب على مركز الفرع
   * (ده بيغطي القيود التلقائية القديمة والجديدة من غير ما نعدّل أي قيد). الباقي في «غير موزّع».
   */
  async report(companyId: string, from: string, to: string): Promise<{ from: string; to: string; rows: CostCenterReportRow[] }> {
    if (from > to) throw new AccountingInputError("تاريخ البداية بعد تاريخ النهاية");
    // القيود المعكوسة وعكسها بيلغوا بعض، فبناخد POSTED و REVERSED زي باقي التقارير.
    const res = await this.db.execute<{ cc: string | null; account_id: string; code: string; name: string; account_type: string; amount: string }>(sql`
      select coalesce(l.cost_center_id, bc.id) as cc, a.id as account_id, a.code, a.name, a.account_type,
             sum(case when a.account_type = 'REVENUE' then l.credit - l.debit else l.debit - l.credit end) as amount
        from journal_entry_lines l
        join journal_entries je on je.id = l.journal_entry_id
        join accounts a on a.id = l.account_id
        left join cost_centers bc on bc.branch_id = je.branch_id and bc.company_id = je.company_id
       where je.company_id = ${companyId}::uuid and je.status in ('POSTED', 'REVERSED')
         and je.entry_date between ${from}::date and ${to}::date
         and a.account_type in ('REVENUE', 'COGS', 'EXPENSE')
         and coalesce(je.source_type, '') <> 'year_end_closing'
       group by coalesce(l.cost_center_id, bc.id), a.id, a.code, a.name, a.account_type
      having sum(l.debit - l.credit) <> 0
       order by a.code`);
    const centers = await this.db.select().from(costCenters).where(eq(costCenters.company_id, companyId)).orderBy(asc(costCenters.code));
    const byId = new Map<string | null, CostCenterReportRow>();
    for (const c of centers) byId.set(c.id, { costCenterId: c.id, code: c.code, name: c.name, revenue: 0, cogs: 0, expenses: 0, net: 0, accounts: [] });
    for (const r of res.rows) {
      let row = byId.get(r.cc);
      if (!row) {
        row = { costCenterId: r.cc, code: null, name: r.cc ? "مركز محذوف" : "غير موزّع على مركز", revenue: 0, cogs: 0, expenses: 0, net: 0, accounts: [] };
        byId.set(r.cc, row);
      }
      const amount = round2(Number(r.amount));
      row.accounts.push({ accountId: r.account_id, code: r.code, name: r.name, accountType: r.account_type, amount });
      if (r.account_type === "REVENUE") row.revenue = round2(row.revenue + amount);
      else if (r.account_type === "COGS") row.cogs = round2(row.cogs + amount);
      else row.expenses = round2(row.expenses + amount);
    }
    const rows = [...byId.values()].map((r) => ({ ...r, net: round2(r.revenue - r.cogs - r.expenses) }));
    // المراكز اللي مفيهاش حركة ومش فعّالة مالهاش لازمة في التقرير
    return { from, to, rows: rows.filter((r) => r.accounts.length > 0 || centers.find((c) => c.id === r.costCenterId)?.is_active) };
  }
}
