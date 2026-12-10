import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { auditDetail } from "../../../../shared/audit/audit-context";
import { businessDateString } from "../../../../shared/time/business-date";
import { branches } from "../../../branches/infrastructure/persistence/branches.tables";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { AccountingConflictError, AccountingInputError } from "../../domain/errors";
import { accounts, recurringEntries, recurringEntryRuns } from "../../infrastructure/persistence/accounting.tables";
import { ReverseJournalEntryHandler } from "../commands/reverse-journal-entry.handler";
import { AccountingPostingService } from "./accounting-posting.service";
import { assertBranch, assertPeriod, dateStr, dayIn, postableAccount, round2 } from "./month-end-helpers";

export interface RecurringEntryView {
  id: string;
  name: string;
  branchId: string | null;
  branchName: string | null;
  debitAccount: { id: string; code: string; name: string };
  creditAccount: { id: string; code: string; name: string };
  amount: number;
  variableAmount: boolean;
  dayOfMonth: number;
  startPeriod: string;
  endPeriod: string | null;
  isActive: boolean;
  notes: string | null;
  lastPeriod: string | null;
  runs: number;
}

export interface RecurringDueItem {
  recurringId: string;
  name: string;
  branchName: string | null;
  debit: string;
  credit: string;
  date: string;
  /** المبلغ الافتراضي (القالب) أو المترحّل لو اترحّل */
  amount: number;
  variableAmount: boolean;
  status: "POSTED" | "DUE" | "NOT_YET";
  runId: string | null;
  journalEntryId: string | null;
}

export interface RecurringInput {
  name: string;
  branchId: string | null;
  debitAccountId: string;
  creditAccountId: string;
  amount: number;
  variableAmount: boolean;
  dayOfMonth: number;
  startPeriod: string;
  endPeriod: string | null;
  isActive: boolean;
  notes: string | null;
}

// القيود المتكررة: قالب (مدين/دائن/مبلغ/يوم في الشهر) وكل شهر المحاسب بيدوس «رحّل» فيتعمل القيد.
// المبلغ المتغير (كهربا/مياه) بيتكتب وقت الترحيل. كل قالب بيترحّل مرة واحدة في الشهر.
@Injectable()
export class RecurringEntriesService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ACCOUNT_REPOSITORY) private readonly accountRepo: AccountRepositoryPort,
    private readonly posting: AccountingPostingService,
    private readonly reverse: ReverseJournalEntryHandler,
    private readonly tx: TransactionService
  ) {}

  async list(companyId: string): Promise<RecurringEntryView[]> {
    const dr = alias(accounts, "dr");
    const cr = alias(accounts, "cr");
    const rows = await this.db
      .select({ r: recurringEntries, drCode: dr.code, drName: dr.name, crCode: cr.code, crName: cr.name, branchName: branches.name })
      .from(recurringEntries)
      .innerJoin(dr, eq(dr.id, recurringEntries.debit_account_id))
      .innerJoin(cr, eq(cr.id, recurringEntries.credit_account_id))
      .leftJoin(branches, eq(branches.id, recurringEntries.branch_id))
      .where(eq(recurringEntries.company_id, companyId))
      .orderBy(asc(recurringEntries.name));
    const stats = new Map<string, { last: string; n: number }>();
    if (rows.length) {
      const s = await this.db
        .select({ id: recurringEntryRuns.recurring_id, last: sql<string>`max(${recurringEntryRuns.period})`, n: sql<number>`count(*)::int` })
        .from(recurringEntryRuns)
        .where(eq(recurringEntryRuns.company_id, companyId))
        .groupBy(recurringEntryRuns.recurring_id);
      for (const x of s) stats.set(x.id, { last: x.last, n: Number(x.n) });
    }
    return rows.map(({ r, drCode, drName, crCode, crName, branchName }) => ({
      id: r.id,
      name: r.name,
      branchId: r.branch_id,
      branchName,
      debitAccount: { id: r.debit_account_id, code: drCode, name: drName },
      creditAccount: { id: r.credit_account_id, code: crCode, name: crName },
      amount: round2(Number(r.amount)),
      variableAmount: r.variable_amount,
      dayOfMonth: r.day_of_month,
      startPeriod: r.start_period,
      endPeriod: r.end_period,
      isActive: r.is_active,
      notes: r.notes,
      lastPeriod: stats.get(r.id)?.last ?? null,
      runs: stats.get(r.id)?.n ?? 0,
    }));
  }

  private async validate(companyId: string, input: RecurringInput) {
    if (!input.name.trim()) throw new AccountingInputError("اكتب اسم القيد");
    assertPeriod(input.startPeriod, "شهر البداية");
    if (input.endPeriod) {
      assertPeriod(input.endPeriod, "شهر النهاية");
      if (input.endPeriod < input.startPeriod) throw new AccountingInputError("شهر النهاية قبل شهر البداية");
    }
    if (!Number.isInteger(input.dayOfMonth) || input.dayOfMonth < 1 || input.dayOfMonth > 28) throw new AccountingInputError("اليوم لازم يكون من 1 لـ 28");
    if (!(input.amount >= 0) || (!input.variableAmount && !(input.amount > 0))) throw new AccountingInputError("المبلغ لازم يكون أكبر من صفر");
    if (input.debitAccountId === input.creditAccountId) throw new AccountingInputError("الحساب المدين هو نفسه الدائن");
    await postableAccount(this.accountRepo, companyId, input.debitAccountId, "الحساب المدين");
    await postableAccount(this.accountRepo, companyId, input.creditAccountId, "الحساب الدائن");
    await assertBranch(this.db, companyId, input.branchId);
  }

  async create(companyId: string, input: RecurringInput, by: string | null): Promise<RecurringEntryView> {
    await this.validate(companyId, input);
    const [row] = await this.db
      .insert(recurringEntries)
      .values({
        company_id: companyId,
        name: input.name.trim(),
        branch_id: input.branchId,
        debit_account_id: input.debitAccountId,
        credit_account_id: input.creditAccountId,
        amount: round2(input.amount),
        variable_amount: input.variableAmount,
        day_of_month: input.dayOfMonth,
        start_period: input.startPeriod,
        end_period: input.endPeriod,
        is_active: input.isActive,
        notes: input.notes?.trim() || null,
        created_by: by,
      })
      .returning({ id: recurringEntries.id });
    auditDetail({ entityType: "recurring_entries", entityId: row.id, after: { name: input.name, amount: input.amount } });
    return (await this.list(companyId)).find((r) => r.id === row.id)!;
  }

  async update(companyId: string, id: string, input: RecurringInput): Promise<RecurringEntryView> {
    await this.find(companyId, id);
    await this.validate(companyId, input);
    await this.db
      .update(recurringEntries)
      .set({
        name: input.name.trim(),
        branch_id: input.branchId,
        debit_account_id: input.debitAccountId,
        credit_account_id: input.creditAccountId,
        amount: round2(input.amount),
        variable_amount: input.variableAmount,
        day_of_month: input.dayOfMonth,
        start_period: input.startPeriod,
        end_period: input.endPeriod,
        is_active: input.isActive,
        notes: input.notes?.trim() || null,
        updated_at: new Date(),
      })
      .where(eq(recurringEntries.id, id));
    auditDetail({ entityType: "recurring_entries", entityId: id, after: { ...input } });
    return (await this.list(companyId)).find((r) => r.id === id)!;
  }

  /** بيتمسح لو ماترحّلش منه حاجة، غير كده بيتوقف بس عشان السجل */
  async remove(companyId: string, id: string): Promise<{ deleted: boolean }> {
    await this.find(companyId, id);
    const [used] = await this.db.select({ id: recurringEntryRuns.id }).from(recurringEntryRuns).where(eq(recurringEntryRuns.recurring_id, id)).limit(1);
    if (used) {
      await this.db.update(recurringEntries).set({ is_active: false, updated_at: new Date() }).where(eq(recurringEntries.id, id));
      return { deleted: false };
    }
    await this.db.delete(recurringEntries).where(eq(recurringEntries.id, id));
    auditDetail({ entityType: "recurring_entries", entityId: id, before: { deleted: true } });
    return { deleted: true };
  }

  async due(companyId: string, period: string): Promise<{ period: string; items: RecurringDueItem[] }> {
    assertPeriod(period);
    const today = businessDateString();
    const templates = (await this.list(companyId)).filter(
      (t) => t.startPeriod <= period && (!t.endPeriod || t.endPeriod >= period)
    );
    const runs = templates.length
      ? await this.db
          .select()
          .from(recurringEntryRuns)
          .where(and(eq(recurringEntryRuns.company_id, companyId), eq(recurringEntryRuns.period, period), inArray(recurringEntryRuns.recurring_id, templates.map((t) => t.id))))
      : [];
    const byTemplate = new Map(runs.map((r) => [r.recurring_id, r]));
    const items: RecurringDueItem[] = [];
    for (const t of templates) {
      const run = byTemplate.get(t.id);
      if (!run && !t.isActive) continue;
      const date = dateStr(dayIn(period, t.dayOfMonth));
      items.push({
        recurringId: t.id,
        name: t.name,
        branchName: t.branchName,
        debit: `${t.debitAccount.code} ${t.debitAccount.name}`,
        credit: `${t.creditAccount.code} ${t.creditAccount.name}`,
        date,
        amount: run ? round2(Number(run.amount)) : t.amount,
        variableAmount: t.variableAmount,
        status: run ? "POSTED" : date > today ? "NOT_YET" : "DUE",
        runId: run?.id ?? null,
        journalEntryId: run?.journal_entry_id ?? null,
      });
    }
    return { period, items };
  }

  async run(companyId: string, period: string, items: { recurringId: string; amount?: number }[], by: string | null): Promise<{ posted: number; total: number }> {
    assertPeriod(period);
    if (items.length === 0) throw new AccountingInputError("اختار القيود اللي هتترحّل");
    return this.tx.run(async () => {
      await this.tx.advisoryLock(`recurring:${companyId}`);
      const today = businessDateString();
      let total = 0;
      for (const item of items) {
        const t = await this.find(companyId, item.recurringId);
        if (!t.is_active) throw new AccountingConflictError(`«${t.name}» متوقف`);
        if (t.start_period > period || (t.end_period && t.end_period < period)) throw new AccountingConflictError(`«${t.name}» مش شغال في شهر ${period}`);
        const [exists] = await this.db
          .select({ id: recurringEntryRuns.id })
          .from(recurringEntryRuns)
          .where(and(eq(recurringEntryRuns.recurring_id, t.id), eq(recurringEntryRuns.period, period)))
          .limit(1);
        if (exists) throw new AccountingConflictError(`«${t.name}» اترحّل بالفعل عن ${period}`);
        const date = dayIn(period, t.day_of_month);
        if (dateStr(date) > today) throw new AccountingConflictError(`«${t.name}» ميعاده ${dateStr(date)} لسه مجاش`);
        const amount = round2(item.amount ?? Number(t.amount));
        if (!(amount > 0)) throw new AccountingInputError(`اكتب مبلغ «${t.name}» عن الشهر ده`);
        const runId = randomUUID();
        const entry = JournalEntry.register({
          companyId,
          entryDate: date,
          sourceType: "recurring_entry",
          sourceId: runId,
          branchId: t.branch_id,
          description: `${t.name} - ${period}`,
          lines: [
            { accountId: t.debit_account_id, debit: amount, credit: 0 },
            { accountId: t.credit_account_id, debit: 0, credit: amount },
          ],
          createdBy: by,
        });
        await this.posting.postOnce(entry);
        await this.db.insert(recurringEntryRuns).values({ id: runId, recurring_id: t.id, company_id: companyId, period, amount, journal_entry_id: entry.id, created_by: by });
        total = round2(total + amount);
      }
      auditDetail({ entityType: "recurring_entry_runs", entityId: `${companyId}:${period}`, after: { posted: items.length, total } });
      return { posted: items.length, total };
    });
  }

  async undoRun(companyId: string, runId: string, by: string | null): Promise<void> {
    await this.tx.run(async () => {
      await this.tx.advisoryLock(`recurring:${companyId}`);
      const [run] = await this.db.select().from(recurringEntryRuns).where(and(eq(recurringEntryRuns.id, runId), eq(recurringEntryRuns.company_id, companyId))).limit(1);
      if (!run) throw new AccountingInputError("الترحيل ده مش موجود");
      await this.db.delete(recurringEntryRuns).where(eq(recurringEntryRuns.id, runId));
      await this.reverse.execute({ entryId: run.journal_entry_id, reversedBy: by, reason: `إلغاء قيد متكرر عن ${run.period}`, allowProtectedSource: true });
      auditDetail({ entityType: "recurring_entry_runs", entityId: runId, before: { period: run.period, amount: Number(run.amount) } });
    });
  }

  private async find(companyId: string, id: string) {
    const [t] = await this.db.select().from(recurringEntries).where(and(eq(recurringEntries.id, id), eq(recurringEntries.company_id, companyId))).limit(1);
    if (!t) throw new AccountingInputError("القيد المتكرر مش موجود");
    return t;
  }
}
