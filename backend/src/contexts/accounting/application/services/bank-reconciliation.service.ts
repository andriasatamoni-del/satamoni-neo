import { Inject, Injectable } from "@nestjs/common";
import { and, asc, eq, sql } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { auditDetail } from "../../../../shared/audit/audit-context";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { AccountingConflictError, AccountingInputError } from "../../domain/errors";
import { bankStatementBalances, bankStatementLines } from "../../infrastructure/persistence/accounting.tables";
import { ReverseJournalEntryHandler } from "../commands/reverse-journal-entry.handler";
import { AccountingPostingService } from "./accounting-posting.service";
import { assertPeriod, dateStr, lastDayOf, postableAccount, round2 } from "./month-end-helpers";

export interface StatementLineView {
  id: string;
  date: string;
  description: string | null;
  reference: string | null;
  amount: number;
  matchKind: "AUTO" | "MANUAL" | "POSTED" | null;
  matched: { journalLineId: string; entryId: string; date: string; description: string | null } | null;
}

export interface LedgerLineView {
  journalLineId: string;
  entryId: string;
  date: string;
  description: string | null;
  sourceType: string;
  /** مدين - دائن على حساب البنك (موجب = دخل البنك) */
  amount: number;
}

export interface BankReconciliation {
  account: { id: string; code: string; name: string };
  period: string;
  /** أول تاريخ في الكشوف المستوردة للحساب ده - التسوية بتبدأ منه */
  startDate: string | null;
  /** رصيد الدفاتر (القيود الملغية وعكسها مش محسوبين لأنهم بيلغوا بعض) */
  bookBalance: number;
  statementBalance: number | null;
  statementLines: StatementLineView[];
  /** قيود على البنك لسه ماظهرتش في الكشف (إيداعات في الطريق/شيكات لسه ماتصرفتش) */
  outstanding: LedgerLineView[];
  outstandingTotal: number;
  /** سطور في الكشف لسه مالهاش قيد (مصاريف بنك/فوايد/تحويلات ماتسجلتش) */
  unrecordedTotal: number;
  /** (رصيد الكشف + المعلّق في الدفاتر) - (رصيد الدفاتر + اللي في الكشف بس) - المفروض صفر */
  difference: number | null;
}

const MATCH_WINDOW_DAYS = 7;

// تسوية البنك: بنستورد كشف الحساب ونطابق كل سطر مع سطر قيد على حساب البنك بنفس المبلغ.
// اللي في الكشف ومالوش قيد (مصاريف بنك مثلا) نعمل له قيد من الشاشة. والتسوية بتقارن رصيد الكشف برصيد الدفاتر بعد المعلّقات.
@Injectable()
export class BankReconciliationService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ACCOUNT_REPOSITORY) private readonly accountRepo: AccountRepositoryPort,
    private readonly posting: AccountingPostingService,
    private readonly reverse: ReverseJournalEntryHandler,
    private readonly tx: TransactionService
  ) {}

  private bank(companyId: string, accountId: string) {
    return postableAccount(this.accountRepo, companyId, accountId, "حساب البنك", ["ASSET"]);
  }

  async importLines(
    companyId: string,
    accountId: string,
    lines: { date: string; description: string | null; reference: string | null; amount: number }[],
    by: string | null
  ): Promise<{ inserted: number; skipped: number }> {
    await this.bank(companyId, accountId);
    return this.tx.run(async () => {
      await this.tx.advisoryLock(`bank-statement:${accountId}`);
      const existing = await this.db
        .select({ date: bankStatementLines.line_date, amount: bankStatementLines.amount, description: bankStatementLines.description, reference: bankStatementLines.reference })
        .from(bankStatementLines)
        .where(eq(bankStatementLines.account_id, accountId));
      const key = (d: string, a: number, desc: string | null, ref: string | null) => `${d}|${round2(a)}|${(desc ?? "").trim()}|${(ref ?? "").trim()}`;
      const seen = new Set(existing.map((e) => key(dateStr(e.date), Number(e.amount), e.description, e.reference)));
      let inserted = 0;
      let skipped = 0;
      const values = [];
      for (const l of lines) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(l.date)) throw new AccountingInputError(`تاريخ غلط في الكشف: ${l.date}`);
        const amount = round2(l.amount);
        if (amount === 0 || !Number.isFinite(amount)) {
          skipped++;
          continue;
        }
        const k = key(l.date, amount, l.description, l.reference);
        // نفس السطر بالظبط اتستورد قبل كده (أو متكرر في نفس الملف) → يتجاهل
        if (seen.has(k)) {
          skipped++;
          continue;
        }
        seen.add(k);
        values.push({
          company_id: companyId,
          account_id: accountId,
          line_date: new Date(`${l.date}T00:00:00.000Z`),
          description: l.description?.trim() || null,
          reference: l.reference?.trim() || null,
          amount,
          created_by: by,
        });
        inserted++;
      }
      if (values.length) await this.db.insert(bankStatementLines).values(values);
      auditDetail({ entityType: "bank_statement_lines", entityId: accountId, after: { inserted, skipped } });
      return { inserted, skipped };
    });
  }

  async setStatementBalance(companyId: string, accountId: string, period: string, balance: number | null, by: string | null): Promise<void> {
    assertPeriod(period);
    await this.bank(companyId, accountId);
    if (balance == null) {
      await this.db.delete(bankStatementBalances).where(and(eq(bankStatementBalances.account_id, accountId), eq(bankStatementBalances.period, period)));
      return;
    }
    await this.db
      .insert(bankStatementBalances)
      .values({ company_id: companyId, account_id: accountId, period, closing_balance: round2(balance), updated_by: by })
      .onConflictDoUpdate({
        target: [bankStatementBalances.account_id, bankStatementBalances.period],
        set: { closing_balance: round2(balance), updated_by: by, updated_at: new Date() },
      });
  }

  async report(companyId: string, accountId: string, period: string): Promise<BankReconciliation> {
    assertPeriod(period);
    const acc = await this.bank(companyId, accountId);
    const end = dateStr(lastDayOf(period));
    const start = `${period}-01`;

    const [first] = await this.db
      .select({ d: sql<string | null>`min(${bankStatementLines.line_date})::text` })
      .from(bankStatementLines)
      .where(eq(bankStatementLines.account_id, accountId));
    const startDate = first?.d ?? null;

    const book = await this.db.execute<{ net: string }>(sql`
      select coalesce(sum(l.debit - l.credit), 0) as net
      from journal_entry_lines l join journal_entries je on je.id = l.journal_entry_id
      where l.account_id = ${accountId}::uuid and je.company_id = ${companyId}::uuid
        and je.status = 'POSTED' and je.reversal_of_entry_id is null and je.entry_date <= ${end}::date`);
    const bookBalance = round2(Number(book.rows[0]?.net ?? 0));

    const [bal] = await this.db
      .select({ v: bankStatementBalances.closing_balance })
      .from(bankStatementBalances)
      .where(and(eq(bankStatementBalances.account_id, accountId), eq(bankStatementBalances.period, period)))
      .limit(1);
    const statementBalance = bal ? round2(Number(bal.v)) : null;

    const matchedInfo = await this.db.execute<{ id: string; entry: string; date: string; description: string | null }>(sql`
      select l.id, je.id as entry, je.entry_date::text as date, coalesce(l.description, je.description) as description
      from bank_statement_lines s
      join journal_entry_lines l on l.id = s.matched_journal_line_id
      join journal_entries je on je.id = l.journal_entry_id
      where s.account_id = ${accountId}::uuid and s.line_date between ${start}::date and ${end}::date`);
    const info = new Map(matchedInfo.rows.map((r) => [r.id, r]));
    const rows = await this.db
      .select()
      .from(bankStatementLines)
      .where(and(eq(bankStatementLines.account_id, accountId), sql`${bankStatementLines.line_date} between ${start}::date and ${end}::date`))
      .orderBy(asc(bankStatementLines.line_date), asc(bankStatementLines.created_at));
    const statementLines: StatementLineView[] = rows.map((r) => {
      const m = r.matched_journal_line_id ? info.get(r.matched_journal_line_id) : undefined;
      return {
        id: r.id,
        date: dateStr(r.line_date),
        description: r.description,
        reference: r.reference,
        amount: round2(Number(r.amount)),
        matchKind: r.match_kind as StatementLineView["matchKind"],
        matched: m ? { journalLineId: m.id, entryId: m.entry, date: m.date, description: m.description } : null,
      };
    });

    const outstanding = startDate ? await this.unmatchedLedger(companyId, accountId, startDate, end) : [];
    const outstandingTotal = round2(outstanding.reduce((s, l) => s + l.amount, 0));
    const unrec = await this.db.execute<{ net: string }>(sql`
      select coalesce(sum(amount), 0) as net from bank_statement_lines
      where account_id = ${accountId}::uuid and matched_journal_line_id is null and line_date <= ${end}::date`);
    const unrecordedTotal = round2(Number(unrec.rows[0]?.net ?? 0));

    return {
      account: { id: acc.id, code: acc.code, name: acc.name },
      period,
      startDate,
      bookBalance,
      statementBalance,
      statementLines,
      outstanding,
      outstandingTotal,
      unrecordedTotal,
      difference: statementBalance == null ? null : round2(statementBalance + outstandingTotal - (bookBalance + unrecordedTotal)),
    };
  }

  /** سطور القيود على البنك من أول الكشف لحد آخر الشهر اللي لسه مالهاش سطر في الكشف (من غير القيود المعكوسة اللي عكسها قبل آخر الشهر) */
  private async unmatchedLedger(companyId: string, accountId: string, from: string, to: string): Promise<LedgerLineView[]> {
    const res = await this.db.execute<{ id: string; entry: string; date: string; description: string | null; source_type: string; amount: string }>(sql`
      select l.id, je.id as entry, je.entry_date::text as date, coalesce(l.description, je.description) as description,
             je.source_type, (l.debit - l.credit) as amount
      from journal_entry_lines l
      join journal_entries je on je.id = l.journal_entry_id
      where l.account_id = ${accountId}::uuid and je.company_id = ${companyId}::uuid
        and je.status = 'POSTED' and je.reversal_of_entry_id is null
        and je.entry_date between ${from}::date and ${to}::date
        and (l.debit - l.credit) <> 0
        and not exists (select 1 from bank_statement_lines s where s.matched_journal_line_id = l.id)
      order by je.entry_date, je.created_at`);
    return res.rows.map((r) => ({
      journalLineId: r.id,
      entryId: r.entry,
      date: r.date,
      description: r.description,
      sourceType: r.source_type,
      amount: round2(Number(r.amount)),
    }));
  }

  /** مطابقة تلقائية: نفس المبلغ بالظبط وفرق التاريخ أسبوع بالكتير، الأقرب في التاريخ الأول */
  async autoMatch(companyId: string, accountId: string, period: string): Promise<{ matched: number }> {
    assertPeriod(period);
    await this.bank(companyId, accountId);
    const end = dateStr(lastDayOf(period));
    return this.tx.run(async () => {
      await this.tx.advisoryLock(`bank-statement:${accountId}`);
      const stmt = await this.db
        .select()
        .from(bankStatementLines)
        .where(and(eq(bankStatementLines.account_id, accountId), sql`${bankStatementLines.matched_journal_line_id} is null`, sql`${bankStatementLines.line_date} <= ${end}::date`))
        .orderBy(asc(bankStatementLines.line_date));
      if (stmt.length === 0) return { matched: 0 };
      const from = dateStr(new Date(stmt[0].line_date.getTime() - MATCH_WINDOW_DAYS * 86400000));
      const to = dateStr(new Date(Math.min(lastDayOf(period).getTime() + MATCH_WINDOW_DAYS * 86400000, Date.now())));
      const ledger = await this.unmatchedLedger(companyId, accountId, from, to);
      const used = new Set<string>();
      let matched = 0;
      for (const s of stmt) {
        const amount = round2(Number(s.amount));
        const sd = s.line_date.getTime();
        let best: LedgerLineView | null = null;
        let bestGap = Infinity;
        for (const l of ledger) {
          if (used.has(l.journalLineId) || l.amount !== amount) continue;
          const gap = Math.abs(new Date(`${l.date}T00:00:00.000Z`).getTime() - sd) / 86400000;
          if (gap <= MATCH_WINDOW_DAYS && gap < bestGap) {
            best = l;
            bestGap = gap;
          }
        }
        if (best) {
          used.add(best.journalLineId);
          await this.db.update(bankStatementLines).set({ matched_journal_line_id: best.journalLineId, match_kind: "AUTO" }).where(eq(bankStatementLines.id, s.id));
          matched++;
        }
      }
      return { matched };
    });
  }

  async match(companyId: string, statementLineId: string, journalLineId: string): Promise<void> {
    await this.tx.run(async () => {
      const s = await this.findLine(companyId, statementLineId);
      if (s.matched_journal_line_id) throw new AccountingConflictError("سطر الكشف متطابق بالفعل - فك المطابقة الأول");
      const res = await this.db.execute<{ account_id: string; company_id: string; amount: string; status: string }>(sql`
        select l.account_id, je.company_id, (l.debit - l.credit) as amount, je.status
        from journal_entry_lines l join journal_entries je on je.id = l.journal_entry_id where l.id = ${journalLineId}::uuid`);
      const l = res.rows[0];
      if (!l || l.company_id !== companyId || l.account_id !== s.account_id) throw new AccountingInputError("سطر القيد مش على حساب البنك ده");
      if (l.status !== "POSTED") throw new AccountingInputError("القيد ده مش مُرحّل أو اتلغى");
      if (round2(Number(l.amount)) !== round2(Number(s.amount))) throw new AccountingInputError("المبلغين مش زي بعض - لو فيه فرق (عمولة مثلا) سجّله كقيد لوحده");
      const [taken] = await this.db.select({ id: bankStatementLines.id }).from(bankStatementLines).where(eq(bankStatementLines.matched_journal_line_id, journalLineId)).limit(1);
      if (taken) throw new AccountingConflictError("سطر القيد ده متطابق مع سطر تاني في الكشف");
      await this.db.update(bankStatementLines).set({ matched_journal_line_id: journalLineId, match_kind: "MANUAL" }).where(eq(bankStatementLines.id, s.id));
    });
  }

  async unmatch(companyId: string, statementLineId: string): Promise<void> {
    const s = await this.findLine(companyId, statementLineId);
    if (s.match_kind === "POSTED") throw new AccountingConflictError("السطر ده اتعمل له قيد من الكشف - امسح السطر لو عايز تلغي القيد");
    await this.db.update(bankStatementLines).set({ matched_journal_line_id: null, match_kind: null }).where(eq(bankStatementLines.id, s.id));
  }

  /** قيد لسطر في الكشف مالوش قيد (مصاريف بنك، فوايد، تحويل ماتسجلش) */
  async postLine(companyId: string, statementLineId: string, counterAccountId: string, description: string | null, branchId: string | null, by: string | null): Promise<{ entryId: string }> {
    return this.tx.run(async () => {
      if (!(await this.tx.lockRow("bank_statement_lines", statementLineId))) throw new AccountingInputError("سطر الكشف مش موجود");
      const s = await this.findLine(companyId, statementLineId);
      if (s.matched_journal_line_id) throw new AccountingConflictError("السطر متطابق بالفعل");
      const counter = await postableAccount(this.accountRepo, companyId, counterAccountId, "الحساب المقابل");
      if (counter.id === s.account_id) throw new AccountingInputError("الحساب المقابل هو حساب البنك نفسه");
      const amount = round2(Number(s.amount));
      const abs = Math.abs(amount);
      const desc = description?.trim() || s.description || "حركة من كشف البنك";
      const entry = JournalEntry.register({
        companyId,
        entryDate: s.line_date,
        sourceType: "bank_statement",
        sourceId: s.id,
        branchId,
        description: `${desc}${s.reference ? ` (${s.reference})` : ""}`,
        lines:
          amount > 0
            ? [
                { accountId: s.account_id, debit: abs, credit: 0 },
                { accountId: counter.id, debit: 0, credit: abs },
              ]
            : [
                { accountId: counter.id, debit: abs, credit: 0 },
                { accountId: s.account_id, debit: 0, credit: abs },
              ],
        createdBy: by,
      });
      if (!(await this.posting.postOnce(entry))) throw new AccountingConflictError("السطر ده اتعمل له قيد قبل كده");
      const res = await this.db.execute<{ id: string }>(sql`select id from journal_entry_lines where journal_entry_id = ${entry.id}::uuid and account_id = ${s.account_id}::uuid limit 1`);
      await this.db.update(bankStatementLines).set({ matched_journal_line_id: res.rows[0].id, match_kind: "POSTED" }).where(eq(bankStatementLines.id, s.id));
      auditDetail({ entityType: "bank_statement_lines", entityId: s.id, after: { posted: entry.id, amount } });
      return { entryId: entry.id };
    });
  }

  async deleteLine(companyId: string, statementLineId: string, by: string | null): Promise<void> {
    await this.tx.run(async () => {
      if (!(await this.tx.lockRow("bank_statement_lines", statementLineId))) throw new AccountingInputError("سطر الكشف مش موجود");
      const s = await this.findLine(companyId, statementLineId);
      let entryId: string | null = null;
      if (s.match_kind === "POSTED" && s.matched_journal_line_id) {
        const res = await this.db.execute<{ entry: string }>(sql`select journal_entry_id as entry from journal_entry_lines where id = ${s.matched_journal_line_id}::uuid`);
        entryId = res.rows[0]?.entry ?? null;
      }
      await this.db.delete(bankStatementLines).where(eq(bankStatementLines.id, s.id));
      if (entryId) await this.reverse.execute({ entryId, reversedBy: by, reason: "مسح سطر من كشف البنك", allowProtectedSource: true });
      auditDetail({ entityType: "bank_statement_lines", entityId: s.id, before: { amount: Number(s.amount), date: dateStr(s.line_date) } });
    });
  }

  private async findLine(companyId: string, id: string) {
    const [s] = await this.db.select().from(bankStatementLines).where(and(eq(bankStatementLines.id, id), eq(bankStatementLines.company_id, companyId))).limit(1);
    if (!s) throw new AccountingInputError("سطر الكشف مش موجود");
    return s;
  }
}
