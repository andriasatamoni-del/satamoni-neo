import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { auditDetail } from "../../../../shared/audit/audit-context";
import { businessDateString } from "../../../../shared/time/business-date";
import { branches } from "../../../branches/infrastructure/persistence/branches.tables";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { ACCOUNTING_PERIOD_REPOSITORY, type AccountingPeriodRepositoryPort } from "../../domain/ports/accounting-period-repository.port";
import { POSTING_ROLE } from "../../domain/posting-role";
import { FixedAssetConflictError, FixedAssetError, FixedAssetNotFoundError } from "../../domain/errors";
import { accounts, fixedAssetDepreciation, fixedAssets } from "../../infrastructure/persistence/accounting.tables";
import { ReverseJournalEntryHandler } from "../commands/reverse-journal-entry.handler";
import { AccountingPostingService } from "./accounting-posting.service";

const round2 = (n: number) => Math.round(n * 100) / 100;
type JournalLineInput = { accountId: string; debit: number; credit: number };

/** "YYYY-MM" */
export type Period = string;

export function periodOf(date: Date | string): Period {
  const s = typeof date === "string" ? date : date.toISOString();
  return s.slice(0, 7);
}

export function nextPeriod(p: Period): Period {
  const [y, m] = p.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

/** عدد الشهور من from لحد to شاملهم (0 لو from بعد to) */
export function monthsBetween(from: Period, to: Period): number {
  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  return Math.max(0, (ty - fy) * 12 + (tm - fm) + 1);
}

function lastDayOf(p: Period): Date {
  const [y, m] = p.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0));
}

const dateStr = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export interface FixedAssetView {
  id: string;
  name: string;
  branchId: string | null;
  branchName: string | null;
  assetAccount: { id: string; code: string; name: string };
  acquisitionDate: string;
  depreciationStart: string;
  cost: number;
  salvageValue: number;
  usefulLifeMonths: number;
  monthlyDepreciation: number;
  openingAccumulated: number;
  accumulated: number;
  bookValue: number;
  remaining: number;
  monthsDepreciated: number;
  lastPeriod: Period | null;
  status: "ACTIVE" | "DISPOSED";
  fullyDepreciated: boolean;
  acquisitionEntryId: string | null;
  disposedAt: string | null;
  disposalProceeds: number | null;
  disposalEntryId: string | null;
  notes: string | null;
}

export interface DepreciationPreviewLine {
  assetId: string;
  name: string;
  branchId: string | null;
  branchName: string | null;
  months: number;
  amount: number;
}

export interface DepreciationPreview {
  period: Period;
  entryDate: string;
  lines: DepreciationPreviewLine[];
  total: number;
  alreadyPosted: { count: number; total: number };
  blockers: string[];
  /** آخر شهر اتعمله إهلاك للشركة (اللي ينفع يتلغي) */
  lastRunPeriod: Period | null;
}

type AssetRow = typeof fixedAssets.$inferSelect;

/** القسط المستحق لأصل لحد الشهر p (ممكن يكون أكتر من شهر لو الأصل اتسجّل متأخر). */
export function dueDepreciation(
  asset: { cost: number; salvage: number; life: number; opening: number; start: Period },
  posted: { total: number; months: number; lastPeriod: Period | null },
  p: Period
): { months: number; amount: number } {
  const depreciable = round2(asset.cost - asset.salvage);
  const remaining = round2(depreciable - asset.opening - posted.total);
  if (remaining <= 0) return { months: 0, amount: 0 };
  const from = posted.lastPeriod ? nextPeriod(posted.lastPeriod) : asset.start;
  const months = monthsBetween(from, p);
  if (months === 0) return { months: 0, amount: 0 };
  const monthly = round2(depreciable / asset.life);
  // آخر شهر في العمر الإنتاجي بياخد الباقي كله عشان فروق التقريب
  const amount = posted.months + months >= asset.life ? remaining : Math.min(remaining, round2(monthly * months));
  return { months, amount: round2(amount) };
}

// الأصول الثابتة والإهلاك: سجل للأصول، قيد شراء (اختياري)، إهلاك شهري بالقسط الثابت، واستبعاد/بيع الأصل.
// كل قيد هنا محمي من زرار العكس العادي؛ بيتلغي من هنا عشان سجل الأصل يفضل مطابق للدفاتر.
@Injectable()
export class FixedAssetsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ACCOUNT_REPOSITORY) private readonly accountRepo: AccountRepositoryPort,
    @Inject(ACCOUNTING_PERIOD_REPOSITORY) private readonly periods: AccountingPeriodRepositoryPort,
    private readonly posting: AccountingPostingService,
    private readonly reverse: ReverseJournalEntryHandler,
    private readonly tx: TransactionService
  ) {}

  async list(companyId: string): Promise<FixedAssetView[]> {
    const rows = await this.db
      .select({ asset: fixedAssets, accountCode: accounts.code, accountName: accounts.name, branchName: branches.name })
      .from(fixedAssets)
      .innerJoin(accounts, eq(accounts.id, fixedAssets.asset_account_id))
      .leftJoin(branches, eq(branches.id, fixedAssets.branch_id))
      .where(eq(fixedAssets.company_id, companyId))
      .orderBy(asc(fixedAssets.status), desc(fixedAssets.acquisition_date), asc(fixedAssets.name));
    const posted = await this.postedByAsset(rows.map((r) => r.asset.id));
    return rows.map((r) => this.view(r.asset, posted.get(r.asset.id), { code: r.accountCode, name: r.accountName }, r.branchName));
  }

  async register(input: {
    companyId: string;
    name: string;
    branchId: string | null;
    assetAccountId: string;
    acquisitionDate: Date;
    cost: number;
    salvageValue: number;
    usefulLifeMonths: number;
    depreciationStart: Date | null;
    openingAccumulated: number;
    paymentAccountId: string | null;
    notes: string | null;
    by: string | null;
  }): Promise<FixedAssetView> {
    return this.tx.run(async () => {
      const cost = round2(input.cost);
      const salvage = round2(input.salvageValue);
      const opening = round2(input.openingAccumulated);
      if (cost <= 0) throw new FixedAssetError("تكلفة الأصل لازم تكون أكبر من صفر");
      if (salvage < 0 || salvage >= cost) throw new FixedAssetError("قيمة الخردة لازم تكون أقل من التكلفة");
      if (!Number.isInteger(input.usefulLifeMonths) || input.usefulLifeMonths < 1 || input.usefulLifeMonths > 600)
        throw new FixedAssetError("العمر الإنتاجي لازم يكون من شهر لـ 600 شهر");
      if (opening < 0 || opening > round2(cost - salvage)) throw new FixedAssetError("الإهلاك المتراكم السابق أكبر من القيمة القابلة للإهلاك");
      if (opening > 0 && input.paymentAccountId) throw new FixedAssetError("الأصل اللي عليه إهلاك سابق بيتسجّل من غير قيد شراء (هو موجود في الأرصدة الافتتاحية)");
      if (input.acquisitionDate.toISOString().slice(0, 10) > businessDateString()) throw new FixedAssetError("تاريخ الشراء في المستقبل");

      const assetAccount = await this.accountRepo.findById(input.assetAccountId);
      if (!assetAccount || assetAccount.companyId !== input.companyId) throw new FixedAssetError("حساب الأصل مش من دليل الشركة دي");
      if (assetAccount.accountType !== "ASSET" || !assetAccount.isPostable || !assetAccount.isActive)
        throw new FixedAssetError(`الحساب ${assetAccount.code} لازم يكون حساب أصول تفصيلي وفعّال`);
      const accumulatedAccount = await this.posting.resolveAccount(POSTING_ROLE.ACCUMULATED_DEPRECIATION, { companyId: input.companyId });
      if (accumulatedAccount?.id === assetAccount.id) throw new FixedAssetError("اختار حساب الأصل نفسه، مش مجمع الإهلاك");

      if (input.branchId) {
        const [branch] = await this.db.select({ companyId: branches.company_id }).from(branches).where(eq(branches.id, input.branchId)).limit(1);
        if (!branch || branch.companyId !== input.companyId) throw new FixedAssetError("الفرع مش تبع الشركة دي");
      }

      const start = input.depreciationStart ?? new Date(`${periodOf(input.acquisitionDate)}-01T00:00:00.000Z`);
      const id = randomUUID();
      let acquisitionEntryId: string | null = null;
      if (input.paymentAccountId) {
        const pay = await this.accountRepo.findById(input.paymentAccountId);
        if (!pay || pay.companyId !== input.companyId) throw new FixedAssetError("حساب السداد مش من دليل الشركة دي");
        if (!pay.isPostable || !pay.isActive) throw new FixedAssetError(`الحساب ${pay.code} لازم يكون تفصيلي وفعّال`);
        if (pay.accountType !== "ASSET" && pay.accountType !== "LIABILITY" && pay.accountType !== "EQUITY")
          throw new FixedAssetError("السداد لازم يكون من خزنة أو بنك أو مورد أو جاري المالك");
        if (pay.id === assetAccount.id) throw new FixedAssetError("حساب السداد هو نفس حساب الأصل");
        const entry = JournalEntry.register({
          companyId: input.companyId,
          entryDate: input.acquisitionDate,
          sourceType: "fixed_asset_acquisition",
          sourceId: id,
          branchId: input.branchId,
          description: `شراء أصل ثابت: ${input.name}`,
          lines: [
            { accountId: assetAccount.id, debit: cost, credit: 0 },
            { accountId: pay.id, debit: 0, credit: cost },
          ],
          createdBy: input.by,
        });
        await this.posting.postOnce(entry);
        acquisitionEntryId = entry.id;
      }

      await this.db.insert(fixedAssets).values({
        id,
        company_id: input.companyId,
        branch_id: input.branchId,
        name: input.name,
        asset_account_id: assetAccount.id,
        acquisition_date: input.acquisitionDate,
        cost,
        salvage_value: salvage,
        useful_life_months: input.usefulLifeMonths,
        opening_accumulated: opening,
        depreciation_start: start,
        acquisition_entry_id: acquisitionEntryId,
        notes: input.notes,
        created_by: input.by,
      });
      auditDetail({ entityType: "fixed_assets", entityId: id, after: { name: input.name, cost, acquisitionEntryId } });
      return (await this.list(input.companyId)).find((a) => a.id === id)!;
    });
  }

  /** مسح أصل اتسجّل غلط: بس لو مالوش إهلاك ومش مستبعد. قيد الشراء بيتعكس. */
  async remove(companyId: string, assetId: string, by: string | null): Promise<void> {
    await this.tx.run(async () => {
      if (!(await this.tx.lockRow("fixed_assets", assetId))) throw new FixedAssetNotFoundError();
      const asset = await this.find(companyId, assetId);
      if (asset.status === "DISPOSED") throw new FixedAssetConflictError("الأصل مستبعد - مينفعش يتمسح");
      const [dep] = await this.db.select({ n: sql<number>`count(*)::int` }).from(fixedAssetDepreciation).where(eq(fixedAssetDepreciation.asset_id, assetId));
      if ((dep?.n ?? 0) > 0) throw new FixedAssetConflictError("الأصل عليه إهلاك مترحّل - ألغي الإهلاك الأول أو استبعده");
      auditDetail({ entityType: "fixed_assets", entityId: assetId, before: { name: asset.name, cost: asset.cost } });
      await this.db.delete(fixedAssets).where(eq(fixedAssets.id, assetId));
      if (asset.acquisition_entry_id) {
        await this.reverse.execute({ entryId: asset.acquisition_entry_id, reversedBy: by, reason: `مسح الأصل ${asset.name}`, allowProtectedSource: true });
      }
    });
  }

  async preview(companyId: string, period: Period): Promise<DepreciationPreview> {
    const today = businessDateString();
    const blockers: string[] = [];
    if (period > periodOf(today)) blockers.push("الشهر ده لسه مجاش");
    const [y, m] = period.split("-").map(Number);
    const p = await this.periods.findByYearMonth(y, m);
    if (p?.status === "CLOSED") blockers.push(`شهر ${period} مقفول - افتحه الأول أو اختار شهر مفتوح`);
    const expense = await this.posting.resolveAccount(POSTING_ROLE.DEPRECIATION_EXPENSE, { companyId });
    const accumulated = await this.posting.resolveAccount(POSTING_ROLE.ACCUMULATED_DEPRECIATION, { companyId });
    if (!expense) blockers.push("حساب مصروف الإهلاك مش متربط - اربطه من ربط الترحيل التلقائي");
    if (!accumulated) blockers.push("حساب مجمع الإهلاك مش متربط - اربطه من ربط الترحيل التلقائي");

    const lines = await this.dueLines(companyId, period);
    const [already] = await this.db
      .select({ n: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${fixedAssetDepreciation.amount}), 0)` })
      .from(fixedAssetDepreciation)
      .where(and(eq(fixedAssetDepreciation.company_id, companyId), eq(fixedAssetDepreciation.period, period)));
    if (lines.length === 0 && blockers.length === 0) blockers.push((already?.n ?? 0) > 0 ? "إهلاك الشهر ده اترحّل بالفعل" : "مفيش أصول عليها إهلاك في الشهر ده");
    return {
      period,
      entryDate: dateStr(lastDayOf(period))!,
      lines,
      total: round2(lines.reduce((s, l) => s + l.amount, 0)),
      alreadyPosted: { count: already?.n ?? 0, total: round2(Number(already?.total ?? 0)) },
      blockers,
      lastRunPeriod: await this.lastRunPeriod(companyId),
    };
  }

  async run(companyId: string, period: Period, by: string | null): Promise<{ period: Period; total: number; entryIds: string[]; assets: number }> {
    return this.tx.run(async () => {
      await this.tx.advisoryLock(`depreciation:${companyId}`);
      const preview = await this.preview(companyId, period);
      if (preview.blockers.length > 0) throw new FixedAssetConflictError(preview.blockers[0]);
      const expense = (await this.posting.resolveAccount(POSTING_ROLE.DEPRECIATION_EXPENSE, { companyId }))!;
      const accumulated = (await this.posting.resolveAccount(POSTING_ROLE.ACCUMULATED_DEPRECIATION, { companyId }))!;

      // قيد لكل فرع عشان مصروف الإهلاك يظهر في ربحية الفرع
      const byBranch = new Map<string | null, DepreciationPreviewLine[]>();
      for (const l of preview.lines) byBranch.set(l.branchId, [...(byBranch.get(l.branchId) ?? []), l]);
      const entryIds: string[] = [];
      for (const [branchId, group] of byBranch) {
        const total = round2(group.reduce((s, l) => s + l.amount, 0));
        const entry = JournalEntry.register({
          companyId,
          entryDate: lastDayOf(period),
          sourceType: "depreciation",
          sourceId: `${period}:${branchId ?? "general"}:${randomUUID().slice(0, 8)}`,
          branchId,
          description: `إهلاك الأصول الثابتة عن شهر ${period}${group[0].branchName ? ` - ${group[0].branchName}` : ""} (${group.length} أصل)`,
          lines: [
            { accountId: expense.id, debit: total, credit: 0 },
            { accountId: accumulated.id, debit: 0, credit: total },
          ] as JournalLineInput[],
          createdBy: by,
        });
        await this.posting.postOnce(entry);
        entryIds.push(entry.id);
        await this.db.insert(fixedAssetDepreciation).values(
          group.map((l) => ({ asset_id: l.assetId, company_id: companyId, period, months: l.months, amount: l.amount, journal_entry_id: entry.id }))
        );
      }
      auditDetail({ entityType: "fixed_asset_depreciation", entityId: `${companyId}:${period}`, after: { total: preview.total, assets: preview.lines.length } });
      return { period, total: preview.total, entryIds, assets: preview.lines.length };
    });
  }

  /** إلغاء إهلاك آخر شهر اترحّل: بيعكس قيوده ويمسح سطوره. */
  async undo(companyId: string, period: Period, by: string | null): Promise<{ period: Period; reversed: number }> {
    return this.tx.run(async () => {
      await this.tx.advisoryLock(`depreciation:${companyId}`);
      const rows = await this.db
        .select({ assetId: fixedAssetDepreciation.asset_id, entryId: fixedAssetDepreciation.journal_entry_id })
        .from(fixedAssetDepreciation)
        .where(and(eq(fixedAssetDepreciation.company_id, companyId), eq(fixedAssetDepreciation.period, period)));
      if (rows.length === 0) throw new FixedAssetConflictError(`مفيش إهلاك مترحّل لشهر ${period}`);
      const [later] = await this.db
        .select({ period: fixedAssetDepreciation.period })
        .from(fixedAssetDepreciation)
        .where(and(eq(fixedAssetDepreciation.company_id, companyId), gt(fixedAssetDepreciation.period, period)))
        .limit(1);
      if (later) throw new FixedAssetConflictError(`فيه إهلاك مترحّل بعده (${later.period}) - ألغي الأحدث الأول`);
      const disposed = await this.db
        .select({ name: fixedAssets.name })
        .from(fixedAssets)
        .where(and(inArray(fixedAssets.id, rows.map((r) => r.assetId)), eq(fixedAssets.status, "DISPOSED")))
        .limit(1);
      if (disposed.length > 0) throw new FixedAssetConflictError(`الأصل ${disposed[0].name} اتستبعد بعد الإهلاك ده - مينفعش يتلغي`);

      auditDetail({ entityType: "fixed_asset_depreciation", entityId: `${companyId}:${period}`, before: { assets: rows.length } });
      await this.db.delete(fixedAssetDepreciation).where(and(eq(fixedAssetDepreciation.company_id, companyId), eq(fixedAssetDepreciation.period, period)));
      const entryIds = [...new Set(rows.map((r) => r.entryId))];
      for (const entryId of entryIds) {
        await this.reverse.execute({ entryId, reversedBy: by, reason: `إلغاء إهلاك شهر ${period}`, allowProtectedSource: true });
      }
      return { period, reversed: entryIds.length };
    });
  }

  /** بيع أو استبعاد أصل: بيقفل حساب الأصل ومجمع إهلاكه، والفرق ربح أو خسارة. */
  async dispose(input: {
    companyId: string;
    assetId: string;
    disposalDate: Date;
    proceeds: number;
    proceedsAccountId: string | null;
    by: string | null;
  }): Promise<FixedAssetView> {
    return this.tx.run(async () => {
      if (!(await this.tx.lockRow("fixed_assets", input.assetId))) throw new FixedAssetNotFoundError();
      const asset = await this.find(input.companyId, input.assetId);
      if (asset.status === "DISPOSED") throw new FixedAssetConflictError("الأصل مستبعد بالفعل");
      const proceeds = round2(input.proceeds);
      if (proceeds < 0) throw new FixedAssetError("مبلغ البيع مينفعش يكون بالسالب");
      const disposal = dateStr(input.disposalDate)!;
      if (disposal > businessDateString()) throw new FixedAssetError("تاريخ الاستبعاد في المستقبل");
      if (disposal < dateStr(asset.acquisition_date)!) throw new FixedAssetError("تاريخ الاستبعاد قبل تاريخ الشراء");
      const posted = (await this.postedByAsset([asset.id])).get(asset.id);
      if (posted?.lastPeriod && posted.lastPeriod > periodOf(disposal))
        throw new FixedAssetConflictError(`الأصل عليه إهلاك مترحّل بعد تاريخ الاستبعاد (${posted.lastPeriod})`);

      const accumulatedTotal = round2(Number(asset.opening_accumulated) + (posted?.total ?? 0));
      const cost = round2(Number(asset.cost));
      const bookValue = round2(cost - accumulatedTotal);
      const gain = round2(proceeds - bookValue);

      const lines: JournalLineInput[] = [];
      if (accumulatedTotal > 0) {
        const acc = await this.posting.resolveAccount(POSTING_ROLE.ACCUMULATED_DEPRECIATION, { companyId: input.companyId });
        if (!acc) throw new FixedAssetError("حساب مجمع الإهلاك مش متربط");
        lines.push({ accountId: acc.id, debit: accumulatedTotal, credit: 0 });
      }
      if (proceeds > 0) {
        if (!input.proceedsAccountId) throw new FixedAssetError("اختار الحساب اللي استلم فلوس البيع");
        const to = await this.accountRepo.findById(input.proceedsAccountId);
        if (!to || to.companyId !== input.companyId) throw new FixedAssetError("حساب الاستلام مش من دليل الشركة دي");
        if (to.accountType !== "ASSET" || !to.isPostable || !to.isActive) throw new FixedAssetError("حساب الاستلام لازم يكون خزنة أو بنك أو مديونية (أصول تفصيلي)");
        if (to.id === asset.asset_account_id) throw new FixedAssetError("حساب الاستلام هو نفس حساب الأصل");
        lines.push({ accountId: to.id, debit: proceeds, credit: 0 });
      }
      if (gain < 0) {
        const loss = await this.posting.resolveAccount(POSTING_ROLE.ASSET_DISPOSAL_LOSS, { companyId: input.companyId });
        if (!loss) throw new FixedAssetError("حساب خسائر استبعاد الأصول مش متربط");
        lines.push({ accountId: loss.id, debit: -gain, credit: 0 });
      }
      lines.push({ accountId: asset.asset_account_id, debit: 0, credit: cost });
      if (gain > 0) {
        const g = await this.posting.resolveAccount(POSTING_ROLE.ASSET_DISPOSAL_GAIN, { companyId: input.companyId });
        if (!g) throw new FixedAssetError("حساب أرباح بيع الأصول مش متربط");
        lines.push({ accountId: g.id, debit: 0, credit: gain });
      }

      const entry = JournalEntry.register({
        companyId: input.companyId,
        entryDate: input.disposalDate,
        sourceType: "fixed_asset_disposal",
        sourceId: asset.id,
        branchId: asset.branch_id,
        description: `${proceeds > 0 ? "بيع" : "استبعاد"} أصل ثابت: ${asset.name}`,
        lines,
        createdBy: input.by,
      });
      await this.posting.postOnce(entry);
      await this.db
        .update(fixedAssets)
        .set({ status: "DISPOSED", disposed_at: input.disposalDate, disposal_proceeds: proceeds, disposal_entry_id: entry.id })
        .where(eq(fixedAssets.id, asset.id));
      auditDetail({ entityType: "fixed_assets", entityId: asset.id, after: { status: "DISPOSED", proceeds, bookValue, gain } });
      return (await this.list(input.companyId)).find((a) => a.id === asset.id)!;
    });
  }

  private async find(companyId: string, assetId: string): Promise<AssetRow> {
    const [asset] = await this.db.select().from(fixedAssets).where(eq(fixedAssets.id, assetId)).limit(1);
    if (!asset || asset.company_id !== companyId) throw new FixedAssetNotFoundError();
    return asset;
  }

  private async lastRunPeriod(companyId: string): Promise<Period | null> {
    const [row] = await this.db
      .select({ period: sql<string | null>`max(${fixedAssetDepreciation.period})` })
      .from(fixedAssetDepreciation)
      .where(eq(fixedAssetDepreciation.company_id, companyId));
    return row?.period ?? null;
  }

  private async postedByAsset(ids: string[]): Promise<Map<string, { total: number; months: number; lastPeriod: Period | null }>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db
      .select({
        assetId: fixedAssetDepreciation.asset_id,
        total: sql<string>`sum(${fixedAssetDepreciation.amount})`,
        months: sql<number>`sum(${fixedAssetDepreciation.months})::int`,
        lastPeriod: sql<string>`max(${fixedAssetDepreciation.period})`,
      })
      .from(fixedAssetDepreciation)
      .where(inArray(fixedAssetDepreciation.asset_id, ids))
      .groupBy(fixedAssetDepreciation.asset_id);
    return new Map(rows.map((r) => [r.assetId, { total: round2(Number(r.total)), months: Number(r.months), lastPeriod: r.lastPeriod }]));
  }

  private async dueLines(companyId: string, period: Period): Promise<DepreciationPreviewLine[]> {
    const rows = await this.db
      .select({ asset: fixedAssets, branchName: branches.name })
      .from(fixedAssets)
      .leftJoin(branches, eq(branches.id, fixedAssets.branch_id))
      .where(and(eq(fixedAssets.company_id, companyId), eq(fixedAssets.status, "ACTIVE")))
      .orderBy(asc(fixedAssets.name));
    const posted = await this.postedByAsset(rows.map((r) => r.asset.id));
    const lines: DepreciationPreviewLine[] = [];
    for (const { asset, branchName } of rows) {
      const due = dueDepreciation(
        {
          cost: Number(asset.cost),
          salvage: Number(asset.salvage_value),
          life: asset.useful_life_months,
          opening: Number(asset.opening_accumulated),
          start: periodOf(asset.depreciation_start),
        },
        posted.get(asset.id) ?? { total: 0, months: 0, lastPeriod: null },
        period
      );
      if (due.amount > 0) lines.push({ assetId: asset.id, name: asset.name, branchId: asset.branch_id, branchName, months: due.months, amount: due.amount });
    }
    return lines;
  }

  private view(
    a: AssetRow,
    posted: { total: number; months: number; lastPeriod: Period | null } | undefined,
    account: { code: string; name: string },
    branchName: string | null
  ): FixedAssetView {
    const cost = round2(Number(a.cost));
    const salvage = round2(Number(a.salvage_value));
    const opening = round2(Number(a.opening_accumulated));
    const accumulated = round2(opening + (posted?.total ?? 0));
    const remaining = round2(cost - salvage - accumulated);
    return {
      id: a.id,
      name: a.name,
      branchId: a.branch_id,
      branchName,
      assetAccount: { id: a.asset_account_id, ...account },
      acquisitionDate: dateStr(a.acquisition_date)!,
      depreciationStart: dateStr(a.depreciation_start)!,
      cost,
      salvageValue: salvage,
      usefulLifeMonths: a.useful_life_months,
      monthlyDepreciation: round2((cost - salvage) / a.useful_life_months),
      openingAccumulated: opening,
      accumulated,
      bookValue: round2(cost - accumulated),
      remaining,
      monthsDepreciated: posted?.months ?? 0,
      lastPeriod: posted?.lastPeriod ?? null,
      status: a.status as "ACTIVE" | "DISPOSED",
      fullyDepreciated: remaining <= 0,
      acquisitionEntryId: a.acquisition_entry_id,
      disposedAt: dateStr(a.disposed_at),
      disposalProceeds: a.disposal_proceeds === null ? null : round2(Number(a.disposal_proceeds)),
      disposalEntryId: a.disposal_entry_id,
      notes: a.notes,
    };
  }
}
