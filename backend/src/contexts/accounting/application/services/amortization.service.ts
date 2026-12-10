import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { alias } from "drizzle-orm/pg-core";
import { and, desc, eq, sql } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { auditDetail } from "../../../../shared/audit/audit-context";
import { businessDateString } from "../../../../shared/time/business-date";
import { branches } from "../../../branches/infrastructure/persistence/branches.tables";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { AccountingConflictError, AccountingInputError } from "../../domain/errors";
import { accounts, amortizationRuns, amortizationSchedules } from "../../infrastructure/persistence/accounting.tables";
import { ReverseJournalEntryHandler } from "../commands/reverse-journal-entry.handler";
import { AccountingPostingService } from "./accounting-posting.service";
import { addMonths, assertBranch, assertPeriod, dateStr, installment, lastDayOf, monthIndex, postableAccount, round2 } from "./month-end-helpers";

export type AmortizationKind = "PREPAID" | "ACCRUED";
const KIND_LABEL: Record<AmortizationKind, string> = { PREPAID: "مصروف مقدم", ACCRUED: "مصروف مستحق" };

export interface AmortizationView {
  id: string;
  kind: AmortizationKind;
  kindLabel: string;
  name: string;
  branchId: string | null;
  branchName: string | null;
  expenseAccount: { id: string; code: string; name: string };
  balanceAccount: { id: string; code: string; name: string };
  totalAmount: number;
  startPeriod: string;
  endPeriod: string;
  months: number;
  monthly: number;
  postedMonths: number;
  postedAmount: number;
  /** مقدم: الباقي اللي لسه ماتحولش مصروف. مستحق: المتحمّل ولسه ماتدفعش */
  remaining: number;
  lastPeriod: string | null;
  status: "ACTIVE" | "DONE" | "SETTLED" | "CANCELLED";
  paymentEntryId: string | null;
  notes: string | null;
}

// المصروف المقدم: دفعنا مرة واحدة (مدين مقدم / دائن خزنة) وكل شهر بيتحوّل جزء لمصروف (مدين مصروف / دائن مقدم).
// المصروف المستحق: كل شهر بنحمّل نصيبه (مدين مصروف / دائن مستحق) ولما ندفع (مدين مستحق / دائن خزنة) والفرق على المصروف.
@Injectable()
export class AmortizationService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ACCOUNT_REPOSITORY) private readonly accountRepo: AccountRepositoryPort,
    private readonly posting: AccountingPostingService,
    private readonly reverse: ReverseJournalEntryHandler,
    private readonly tx: TransactionService
  ) {}

  async list(companyId: string): Promise<AmortizationView[]> {
    const ex = alias(accounts, "ex");
    const ba = alias(accounts, "ba");
    const rows = await this.db
      .select({ s: amortizationSchedules, exCode: ex.code, exName: ex.name, baCode: ba.code, baName: ba.name, branchName: branches.name })
      .from(amortizationSchedules)
      .innerJoin(ex, eq(ex.id, amortizationSchedules.expense_account_id))
      .innerJoin(ba, eq(ba.id, amortizationSchedules.balance_account_id))
      .leftJoin(branches, eq(branches.id, amortizationSchedules.branch_id))
      .where(eq(amortizationSchedules.company_id, companyId))
      .orderBy(desc(amortizationSchedules.created_at));
    const stats = await this.db
      .select({
        id: amortizationRuns.schedule_id,
        n: sql<number>`count(*)::int`,
        total: sql<string>`coalesce(sum(${amortizationRuns.amount}), 0)`,
        last: sql<string>`max(${amortizationRuns.period})`,
      })
      .from(amortizationRuns)
      .where(eq(amortizationRuns.company_id, companyId))
      .groupBy(amortizationRuns.schedule_id);
    const byId = new Map(stats.map((s) => [s.id, s]));
    return rows.map(({ s, exCode, exName, baCode, baName, branchName }) => {
      const st = byId.get(s.id);
      const posted = round2(Number(st?.total ?? 0));
      const n = Number(st?.n ?? 0);
      const total = round2(Number(s.total_amount));
      const kind = s.kind as AmortizationKind;
      const remaining =
        s.status === "SETTLED" ? 0 : kind === "PREPAID" ? (s.payment_entry_id || n > 0 ? round2(total - posted) : 0) : posted;
      return {
        id: s.id,
        kind,
        kindLabel: KIND_LABEL[kind],
        name: s.name,
        branchId: s.branch_id,
        branchName,
        expenseAccount: { id: s.expense_account_id, code: exCode, name: exName },
        balanceAccount: { id: s.balance_account_id, code: baCode, name: baName },
        totalAmount: total,
        startPeriod: s.start_period,
        endPeriod: addMonths(s.start_period, s.months - 1),
        months: s.months,
        monthly: installment(total, s.months, 0),
        postedMonths: n,
        postedAmount: posted,
        remaining,
        lastPeriod: st?.last ?? null,
        status: s.status === "ACTIVE" && n >= s.months ? "DONE" : (s.status as AmortizationView["status"]),
        paymentEntryId: s.payment_entry_id,
        notes: s.notes,
      };
    });
  }

  async create(input: {
    companyId: string;
    kind: AmortizationKind;
    name: string;
    branchId: string | null;
    expenseAccountId: string;
    balanceAccountId: string;
    totalAmount: number;
    startPeriod: string;
    months: number;
    /** مقدم بس: لو اتكتب بيتعمل قيد الدفع (مدين مقدم / دائن الحساب ده) */
    paymentAccountId: string | null;
    paymentDate: Date | null;
    notes: string | null;
    by: string | null;
  }): Promise<AmortizationView> {
    const { companyId, kind } = input;
    if (!input.name.trim()) throw new AccountingInputError("اكتب اسم المصروف");
    assertPeriod(input.startPeriod, "شهر البداية");
    if (!Number.isInteger(input.months) || input.months < 1 || input.months > 120) throw new AccountingInputError("عدد الشهور من 1 لـ 120");
    const total = round2(input.totalAmount);
    if (!(total > 0)) throw new AccountingInputError("المبلغ لازم يكون أكبر من صفر");
    await postableAccount(this.accountRepo, companyId, input.expenseAccountId, "حساب المصروف", ["EXPENSE", "COGS"]);
    const balance = await postableAccount(
      this.accountRepo,
      companyId,
      input.balanceAccountId,
      kind === "PREPAID" ? "حساب المصروفات المقدمة" : "حساب المصروفات المستحقة",
      kind === "PREPAID" ? ["ASSET"] : ["LIABILITY"]
    );
    await assertBranch(this.db, companyId, input.branchId);
    if (kind === "ACCRUED" && input.paymentAccountId) throw new AccountingInputError("المصروف المستحق بيتدفع في الآخر من زرار السداد");

    return this.tx.run(async () => {
      const id = randomUUID();
      let paymentEntryId: string | null = null;
      if (kind === "PREPAID" && input.paymentAccountId) {
        const pay = await postableAccount(this.accountRepo, companyId, input.paymentAccountId, "الحساب اللي اتدفع منه");
        if (pay.id === balance.id) throw new AccountingInputError("الحساب اللي اتدفع منه هو حساب المقدم نفسه");
        const date = input.paymentDate ?? new Date(`${businessDateString()}T00:00:00.000Z`);
        if (dateStr(date) > businessDateString()) throw new AccountingInputError("تاريخ الدفع في المستقبل");
        const entry = JournalEntry.register({
          companyId,
          entryDate: date,
          sourceType: "prepaid_payment",
          sourceId: id,
          branchId: input.branchId,
          description: `دفع مقدم: ${input.name.trim()} (${input.months} شهر من ${input.startPeriod})`,
          lines: [
            { accountId: balance.id, debit: total, credit: 0 },
            { accountId: pay.id, debit: 0, credit: total },
          ],
          createdBy: input.by,
        });
        await this.posting.postOnce(entry);
        paymentEntryId = entry.id;
      }
      await this.db.insert(amortizationSchedules).values({
        id,
        company_id: companyId,
        kind,
        name: input.name.trim(),
        branch_id: input.branchId,
        expense_account_id: input.expenseAccountId,
        balance_account_id: balance.id,
        total_amount: total,
        start_period: input.startPeriod,
        months: input.months,
        payment_entry_id: paymentEntryId,
        notes: input.notes?.trim() || null,
        created_by: input.by,
      });
      auditDetail({ entityType: "amortization_schedules", entityId: id, after: { kind, total, months: input.months } });
      return (await this.list(companyId)).find((s) => s.id === id)!;
    });
  }

  /** الشهور المستحقة لحد period (كل شهر لسه ماترحّلش وآخر يوم فيه عدّى) */
  async preview(companyId: string, period: string): Promise<{ period: string; items: { scheduleId: string; name: string; kindLabel: string; period: string; amount: number }[]; total: number; blockers: string[] }> {
    assertPeriod(period);
    const today = businessDateString();
    const blockers: string[] = [];
    if (dateStr(lastDayOf(period)) > today) blockers.push(`شهر ${period} لسه ماخلصش - التوزيع بيتعمل بآخر يوم في الشهر`);
    const schedules = (await this.list(companyId)).filter((s) => s.status === "ACTIVE");
    const items: { scheduleId: string; name: string; kindLabel: string; period: string; amount: number }[] = [];
    for (const s of schedules) {
      const done = new Set(
        (await this.db.select({ p: amortizationRuns.period }).from(amortizationRuns).where(eq(amortizationRuns.schedule_id, s.id))).map((r) => r.p)
      );
      for (let i = 0; i < s.months; i++) {
        const p = addMonths(s.startPeriod, i);
        if (p > period) break;
        if (done.has(p) || dateStr(lastDayOf(p)) > today) continue;
        items.push({ scheduleId: s.id, name: s.name, kindLabel: s.kindLabel, period: p, amount: installment(s.totalAmount, s.months, i) });
      }
    }
    items.sort((a, b) => a.period.localeCompare(b.period) || a.name.localeCompare(b.name));
    return { period, items, total: round2(items.reduce((t, i) => t + i.amount, 0)), blockers };
  }

  async run(companyId: string, period: string, by: string | null): Promise<{ posted: number; total: number }> {
    return this.tx.run(async () => {
      await this.tx.advisoryLock(`amortization:${companyId}`);
      const { items, total } = await this.preview(companyId, period);
      if (items.length === 0) throw new AccountingConflictError("مفيش شهور مستحقة للتوزيع");
      const schedules = new Map((await this.db.select().from(amortizationSchedules).where(eq(amortizationSchedules.company_id, companyId))).map((s) => [s.id, s]));
      for (const it of items) {
        const s = schedules.get(it.scheduleId)!;
        const runId = randomUUID();
        const kind = s.kind as AmortizationKind;
        const entry = JournalEntry.register({
          companyId,
          entryDate: lastDayOf(it.period),
          sourceType: "amortization",
          sourceId: runId,
          branchId: s.branch_id,
          description: `${kind === "PREPAID" ? "استهلاك مصروف مقدم" : "تحميل مصروف مستحق"}: ${s.name} - ${it.period} (${monthIndex(s.start_period, it.period) + 1}/${s.months})`,
          lines: [
            { accountId: s.expense_account_id, debit: it.amount, credit: 0 },
            { accountId: s.balance_account_id, debit: 0, credit: it.amount },
          ],
          createdBy: by,
        });
        await this.posting.postOnce(entry);
        await this.db.insert(amortizationRuns).values({ id: runId, schedule_id: s.id, company_id: companyId, period: it.period, amount: it.amount, journal_entry_id: entry.id });
      }
      auditDetail({ entityType: "amortization_runs", entityId: `${companyId}:${period}`, after: { posted: items.length, total } });
      return { posted: items.length, total };
    });
  }

  /** إلغاء آخر شهر اترحّل للجدول ده */
  async undoLast(companyId: string, scheduleId: string, by: string | null): Promise<{ period: string }> {
    return this.tx.run(async () => {
      await this.tx.advisoryLock(`amortization:${companyId}`);
      const s = await this.find(companyId, scheduleId);
      if (s.status === "SETTLED") throw new AccountingConflictError("المصروف ده اتسدد - ألغي السداد الأول");
      const [last] = await this.db.select().from(amortizationRuns).where(eq(amortizationRuns.schedule_id, s.id)).orderBy(desc(amortizationRuns.period)).limit(1);
      if (!last) throw new AccountingConflictError("مفيش شهور مترحّلة");
      await this.db.delete(amortizationRuns).where(eq(amortizationRuns.id, last.id));
      await this.reverse.execute({ entryId: last.journal_entry_id, reversedBy: by, reason: `إلغاء توزيع ${s.name} عن ${last.period}`, allowProtectedSource: true });
      return { period: last.period };
    });
  }

  /** سداد المصروف المستحق: مدين المستحق بالمتحمّل، والفرق عن المدفوع على المصروف، دائن الخزنة بالمدفوع */
  async settle(companyId: string, scheduleId: string, input: { date: Date; amountPaid: number; paymentAccountId: string; by: string | null }): Promise<AmortizationView> {
    return this.tx.run(async () => {
      if (!(await this.tx.lockRow("amortization_schedules", scheduleId))) throw new AccountingInputError("الجدول مش موجود");
      const s = await this.find(companyId, scheduleId);
      if (s.kind !== "ACCRUED") throw new AccountingInputError("السداد للمصروف المستحق بس");
      if (s.status !== "ACTIVE") throw new AccountingConflictError("المصروف ده مش ساري");
      if (dateStr(input.date) > businessDateString()) throw new AccountingInputError("التاريخ في المستقبل");
      const paid = round2(input.amountPaid);
      if (!(paid > 0)) throw new AccountingInputError("المبلغ المدفوع لازم يكون أكبر من صفر");
      const pay = await postableAccount(this.accountRepo, companyId, input.paymentAccountId, "الحساب اللي اتدفع منه", ["ASSET"]);
      const [agg] = await this.db.select({ total: sql<string>`coalesce(sum(${amortizationRuns.amount}), 0)` }).from(amortizationRuns).where(eq(amortizationRuns.schedule_id, s.id));
      const accrued = round2(Number(agg?.total ?? 0));
      const diff = round2(paid - accrued);
      const lines: { accountId: string; debit: number; credit: number }[] = [];
      if (accrued > 0) lines.push({ accountId: s.balance_account_id, debit: accrued, credit: 0 });
      if (diff > 0) lines.push({ accountId: s.expense_account_id, debit: diff, credit: 0 });
      lines.push({ accountId: pay.id, debit: 0, credit: paid });
      if (diff < 0) lines.push({ accountId: s.expense_account_id, debit: 0, credit: -diff });
      const entry = JournalEntry.register({
        companyId,
        entryDate: input.date,
        sourceType: "accrual_settlement",
        sourceId: randomUUID(),
        branchId: s.branch_id,
        description: `سداد مصروف مستحق: ${s.name}${diff !== 0 ? ` (فرق ${diff > 0 ? "زيادة" : "توفير"} ${Math.abs(diff)})` : ""}`,
        lines,
        createdBy: input.by,
      });
      await this.posting.postOnce(entry);
      await this.db.update(amortizationSchedules).set({ status: "SETTLED", settlement_entry_id: entry.id }).where(eq(amortizationSchedules.id, s.id));
      auditDetail({ entityType: "amortization_schedules", entityId: s.id, after: { settled: paid, accrued } });
      return (await this.list(companyId)).find((x) => x.id === s.id)!;
    });
  }

  async unsettle(companyId: string, scheduleId: string, by: string | null): Promise<void> {
    await this.tx.run(async () => {
      if (!(await this.tx.lockRow("amortization_schedules", scheduleId))) throw new AccountingInputError("الجدول مش موجود");
      const s = await this.find(companyId, scheduleId);
      if (s.status !== "SETTLED" || !s.settlement_entry_id) throw new AccountingConflictError("المصروف ده مش متسدد");
      const entryId = s.settlement_entry_id;
      await this.db.update(amortizationSchedules).set({ status: "ACTIVE", settlement_entry_id: null }).where(eq(amortizationSchedules.id, s.id));
      await this.reverse.execute({ entryId, reversedBy: by, reason: `إلغاء سداد ${s.name}`, allowProtectedSource: true });
    });
  }

  /** من غير ترحيلات: بيتمسح (وقيد الدفع بيتعكس). بترحيلات: بيتوقف والباقي يفضل في الحساب */
  async cancel(companyId: string, scheduleId: string, by: string | null): Promise<{ deleted: boolean }> {
    return this.tx.run(async () => {
      if (!(await this.tx.lockRow("amortization_schedules", scheduleId))) throw new AccountingInputError("الجدول مش موجود");
      const s = await this.find(companyId, scheduleId);
      if (s.status === "SETTLED") throw new AccountingConflictError("المصروف ده اتسدد - ألغي السداد الأول");
      const [run] = await this.db.select({ id: amortizationRuns.id }).from(amortizationRuns).where(eq(amortizationRuns.schedule_id, s.id)).limit(1);
      if (run) {
        await this.db.update(amortizationSchedules).set({ status: "CANCELLED" }).where(eq(amortizationSchedules.id, s.id));
        return { deleted: false };
      }
      const paymentEntry = s.payment_entry_id;
      await this.db.delete(amortizationSchedules).where(eq(amortizationSchedules.id, s.id));
      if (paymentEntry) await this.reverse.execute({ entryId: paymentEntry, reversedBy: by, reason: `مسح مصروف مقدم: ${s.name}`, allowProtectedSource: true });
      auditDetail({ entityType: "amortization_schedules", entityId: s.id, before: { name: s.name, total: Number(s.total_amount) } });
      return { deleted: true };
    });
  }

  async reactivate(companyId: string, scheduleId: string): Promise<void> {
    const s = await this.find(companyId, scheduleId);
    if (s.status !== "CANCELLED") throw new AccountingConflictError("الجدول مش متوقف");
    await this.db.update(amortizationSchedules).set({ status: "ACTIVE" }).where(eq(amortizationSchedules.id, s.id));
  }

  private async find(companyId: string, id: string) {
    const [s] = await this.db.select().from(amortizationSchedules).where(and(eq(amortizationSchedules.id, id), eq(amortizationSchedules.company_id, companyId))).limit(1);
    if (!s) throw new AccountingInputError("الجدول مش موجود");
    return s;
  }
}

