import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { auditDetail } from "../../../../shared/audit/audit-context";
import { businessDateString } from "../../../../shared/time/business-date";
import { branches } from "../../../branches/infrastructure/persistence/branches.tables";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { AccountingConflictError, AccountingInputError } from "../../domain/errors";
import { accounts, custodyHolders, custodyTransactions } from "../../infrastructure/persistence/accounting.tables";
import { ReverseJournalEntryHandler } from "../commands/reverse-journal-entry.handler";
import { AccountingPostingService } from "./accounting-posting.service";
import { assertBranch, dateStr, postableAccount, round2 } from "./month-end-helpers";

export type CustodyKind = "ISSUE" | "SETTLE" | "RETURN";
const SOURCE: Record<CustodyKind, string> = { ISSUE: "custody_issue", SETTLE: "custody_settle", RETURN: "custody_return" };
const KIND_LABEL: Record<CustodyKind, string> = { ISSUE: "صرف عهدة", SETTLE: "تسوية بفواتير", RETURN: "رد نقدية" };
/** أثر الحركة على رصيد العهدة */
const SIGN: Record<CustodyKind, number> = { ISSUE: 1, SETTLE: -1, RETURN: -1 };

export interface CustodyHolderView {
  id: string;
  name: string;
  branchId: string | null;
  branchName: string | null;
  account: { id: string; code: string; name: string };
  isActive: boolean;
  notes: string | null;
  /** موجب = معاه فلوس لسه ماتسوّتش، سالب = صرف من جيبه وليه عندنا */
  balance: number;
  lastMovement: string | null;
  oldestOpenIssue: string | null;
}

export interface CustodyTransactionView {
  id: string;
  kind: CustodyKind;
  kindLabel: string;
  date: string;
  amount: number;
  description: string | null;
  cashAccount: { code: string; name: string } | null;
  journalEntryId: string;
  status: "ACTIVE" | "VOIDED";
  voidReason: string | null;
  lines: { account: string; amount: number; description: string | null }[];
}

// العُهد: صرف (مدين العهدة باسم الشخص / دائن الخزنة)، تسوية بفواتير (مدين المصروفات / دائن العهدة)، رد الباقي (مدين الخزنة / دائن العهدة).
// الرصيد لكل شخص محسوب من الحركات السارية. سطر العهدة في القيد عليه reference custody + id الشخص.
@Injectable()
export class CustodyService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ACCOUNT_REPOSITORY) private readonly accountRepo: AccountRepositoryPort,
    private readonly posting: AccountingPostingService,
    private readonly reverse: ReverseJournalEntryHandler,
    private readonly tx: TransactionService
  ) {}

  async holders(companyId: string): Promise<CustodyHolderView[]> {
    const rows = await this.db
      .select({ h: custodyHolders, code: accounts.code, accName: accounts.name, branchName: branches.name })
      .from(custodyHolders)
      .innerJoin(accounts, eq(accounts.id, custodyHolders.account_id))
      .leftJoin(branches, eq(branches.id, custodyHolders.branch_id))
      .where(eq(custodyHolders.company_id, companyId))
      .orderBy(asc(custodyHolders.name));
    const tx = await this.db
      .select({ holder: custodyTransactions.holder_id, kind: custodyTransactions.kind, date: custodyTransactions.tx_date, amount: custodyTransactions.amount })
      .from(custodyTransactions)
      .where(and(eq(custodyTransactions.company_id, companyId), eq(custodyTransactions.status, "ACTIVE")))
      .orderBy(asc(custodyTransactions.tx_date), asc(custodyTransactions.created_at));
    const byHolder = new Map<string, typeof tx>();
    for (const t of tx) byHolder.set(t.holder, [...(byHolder.get(t.holder) ?? []), t]);
    return rows.map(({ h, code, accName, branchName }) => {
      const list = byHolder.get(h.id) ?? [];
      const balance = round2(list.reduce((s, t) => s + SIGN[t.kind as CustodyKind] * Number(t.amount), 0));
      return {
        id: h.id,
        name: h.name,
        branchId: h.branch_id,
        branchName,
        account: { id: h.account_id, code, name: accName },
        isActive: h.is_active,
        notes: h.notes,
        balance,
        lastMovement: list.length ? dateStr(list[list.length - 1].date) : null,
        oldestOpenIssue: balance > 0 ? oldestOpen(list) : null,
      };
    });
  }

  async saveHolder(
    companyId: string,
    id: string | null,
    input: { name: string; branchId: string | null; accountId: string; isActive: boolean; notes: string | null },
    by: string | null
  ): Promise<CustodyHolderView> {
    if (!input.name.trim()) throw new AccountingInputError("اكتب اسم صاحب العهدة");
    await postableAccount(this.accountRepo, companyId, input.accountId, "حساب العهدة", ["ASSET"]);
    await assertBranch(this.db, companyId, input.branchId);
    let holderId = id;
    if (id) {
      const h = await this.findHolder(companyId, id);
      if (h.account_id !== input.accountId) {
        const [moved] = await this.db.select({ id: custodyTransactions.id }).from(custodyTransactions).where(eq(custodyTransactions.holder_id, id)).limit(1);
        if (moved) throw new AccountingConflictError("مينفعش تغيّر حساب العهدة بعد ما اتسجل عليه حركات");
      }
      await this.db
        .update(custodyHolders)
        .set({ name: input.name.trim(), branch_id: input.branchId, account_id: input.accountId, is_active: input.isActive, notes: input.notes?.trim() || null })
        .where(eq(custodyHolders.id, id));
    } else {
      const [row] = await this.db
        .insert(custodyHolders)
        .values({ company_id: companyId, name: input.name.trim(), branch_id: input.branchId, account_id: input.accountId, is_active: input.isActive, notes: input.notes?.trim() || null, created_by: by })
        .returning({ id: custodyHolders.id });
      holderId = row.id;
    }
    auditDetail({ entityType: "custody_holders", entityId: holderId!, after: { ...input } });
    return (await this.holders(companyId)).find((h) => h.id === holderId)!;
  }

  async transactions(companyId: string, holderId: string): Promise<CustodyTransactionView[]> {
    await this.findHolder(companyId, holderId);
    const rows = await this.db
      .select({ t: custodyTransactions, code: accounts.code, accName: accounts.name })
      .from(custodyTransactions)
      .leftJoin(accounts, eq(accounts.id, custodyTransactions.cash_account_id))
      .where(eq(custodyTransactions.holder_id, holderId))
      .orderBy(desc(custodyTransactions.tx_date), desc(custodyTransactions.created_at));
    const settleIds = rows.filter((r) => r.t.kind === "SETTLE").map((r) => r.t.journal_entry_id);
    const lines = new Map<string, CustodyTransactionView["lines"]>();
    if (settleIds.length) {
      const res = await this.db.execute<{ entry: string; code: string; name: string; debit: string; description: string | null }>(sql`
        select l.journal_entry_id as entry, a.code, a.name, l.debit, l.description
        from journal_entry_lines l join accounts a on a.id = l.account_id
        where l.journal_entry_id in (${sql.join(settleIds.map((x) => sql`${x}::uuid`), sql`, `)}) and l.debit > 0
        order by a.code`);
      for (const l of res.rows)
        lines.set(l.entry, [...(lines.get(l.entry) ?? []), { account: `${l.code} ${l.name}`, amount: round2(Number(l.debit)), description: l.description }]);
    }
    return rows.map(({ t, code, accName }) => ({
      id: t.id,
      kind: t.kind as CustodyKind,
      kindLabel: KIND_LABEL[t.kind as CustodyKind],
      date: dateStr(t.tx_date),
      amount: round2(Number(t.amount)),
      description: t.description,
      cashAccount: code ? { code, name: accName! } : null,
      journalEntryId: t.journal_entry_id,
      status: t.status as "ACTIVE" | "VOIDED",
      voidReason: t.void_reason,
      lines: lines.get(t.journal_entry_id) ?? [],
    }));
  }

  async record(input: {
    companyId: string;
    holderId: string;
    kind: CustodyKind;
    date: Date;
    amount?: number;
    cashAccountId: string | null;
    description: string | null;
    lines?: { accountId: string; amount: number; description: string | null; branchId?: string | null }[];
    by: string | null;
  }): Promise<{ id: string; balance: number }> {
    const { companyId, kind } = input;
    if (dateStr(input.date) > businessDateString()) throw new AccountingInputError("التاريخ في المستقبل");
    return this.tx.run(async () => {
      if (!(await this.tx.lockRow("custody_holders", input.holderId))) throw new AccountingInputError("صاحب العهدة مش موجود");
      const h = await this.findHolder(companyId, input.holderId);
      if (!h.is_active && kind === "ISSUE") throw new AccountingConflictError("صاحب العهدة متوقف");
      const ref = { referenceType: "custody", referenceId: h.id };
      const desc = input.description?.trim() || null;
      let amount: number;
      let lines: { accountId: string; debit: number; credit: number; description?: string | null; referenceType?: string; referenceId?: string }[];
      let cashAccountId: string | null = null;

      if (kind === "SETTLE") {
        const items = (input.lines ?? []).filter((l) => round2(l.amount) > 0);
        if (items.length === 0) throw new AccountingInputError("ضيف سطر مصروف واحد على الأقل");
        lines = [];
        for (const l of items) {
          const acc = await postableAccount(this.accountRepo, companyId, l.accountId, "حساب المصروف");
          if (acc.id === h.account_id) throw new AccountingInputError("حساب المصروف هو حساب العهدة نفسه");
          lines.push({ accountId: acc.id, debit: round2(l.amount), credit: 0, description: l.description?.trim() || null });
        }
        amount = round2(lines.reduce((s, l) => s + l.debit, 0));
        lines.push({ accountId: h.account_id, debit: 0, credit: amount, description: `تسوية عهدة ${h.name}`, ...ref });
      } else {
        amount = round2(input.amount ?? 0);
        if (!(amount > 0)) throw new AccountingInputError("المبلغ لازم يكون أكبر من صفر");
        if (!input.cashAccountId) throw new AccountingInputError(kind === "ISSUE" ? "اختار الخزنة أو البنك اللي اتصرف منه" : "اختار الخزنة اللي الفلوس رجعت فيها");
        const cash = await postableAccount(this.accountRepo, companyId, input.cashAccountId, "الخزنة", ["ASSET"]);
        if (cash.id === h.account_id) throw new AccountingInputError("الخزنة هي حساب العهدة نفسه");
        cashAccountId = cash.id;
        lines =
          kind === "ISSUE"
            ? [
                { accountId: h.account_id, debit: amount, credit: 0, description: `عهدة ${h.name}`, ...ref },
                { accountId: cash.id, debit: 0, credit: amount },
              ]
            : [
                { accountId: cash.id, debit: amount, credit: 0 },
                { accountId: h.account_id, debit: 0, credit: amount, description: `رد عهدة ${h.name}`, ...ref },
              ];
      }

      if (kind === "RETURN") {
        const balance = (await this.holders(companyId)).find((x) => x.id === h.id)?.balance ?? 0;
        if (amount > balance + 0.005) throw new AccountingConflictError(`المبلغ أكبر من رصيد العهدة (${balance})`);
      }

      const id = randomUUID();
      const entry = JournalEntry.register({
        companyId,
        entryDate: input.date,
        sourceType: SOURCE[kind],
        sourceId: id,
        branchId: h.branch_id,
        description: `${KIND_LABEL[kind]} - ${h.name}${desc ? ` - ${desc}` : ""}`,
        lines,
        createdBy: input.by,
      });
      await this.posting.postOnce(entry);
      await this.db.insert(custodyTransactions).values({
        id,
        company_id: companyId,
        holder_id: h.id,
        kind,
        tx_date: input.date,
        amount,
        cash_account_id: cashAccountId,
        description: desc,
        journal_entry_id: entry.id,
        created_by: input.by,
      });
      auditDetail({ entityType: "custody_transactions", entityId: id, after: { kind, amount, holder: h.name } });
      const balance = (await this.holders(companyId)).find((x) => x.id === h.id)?.balance ?? 0;
      return { id, balance };
    });
  }

  async void(companyId: string, id: string, reason: string, by: string | null): Promise<void> {
    if (!reason.trim()) throw new AccountingInputError("لازم تكتب سبب الإلغاء");
    await this.tx.run(async () => {
      if (!(await this.tx.lockRow("custody_transactions", id))) throw new AccountingInputError("الحركة مش موجودة");
      const [t] = await this.db.select().from(custodyTransactions).where(and(eq(custodyTransactions.id, id), eq(custodyTransactions.company_id, companyId))).limit(1);
      if (!t) throw new AccountingInputError("الحركة مش موجودة");
      if (t.status === "VOIDED") throw new AccountingConflictError("الحركة ملغية بالفعل");
      await this.reverse.execute({ entryId: t.journal_entry_id, reversedBy: by, reason: `إلغاء ${KIND_LABEL[t.kind as CustodyKind]}: ${reason.trim()}`, allowProtectedSource: true });
      await this.db.update(custodyTransactions).set({ status: "VOIDED", voided_by: by, voided_at: new Date(), void_reason: reason.trim() }).where(eq(custodyTransactions.id, id));
      auditDetail({ entityType: "custody_transactions", entityId: id, before: { status: "ACTIVE" }, after: { status: "VOIDED", reason } });
    });
  }

  private async findHolder(companyId: string, id: string) {
    const [h] = await this.db.select().from(custodyHolders).where(and(eq(custodyHolders.id, id), eq(custodyHolders.company_id, companyId))).limit(1);
    if (!h) throw new AccountingInputError("صاحب العهدة مش موجود");
    return h;
  }
}

/** تاريخ أقدم صرف لسه ماتسوّاش (التسويات والردود بتقفل الأقدم الأول) */
export function oldestOpen(list: { kind: string; date: Date; amount: number | string }[]): string | null {
  const open: { date: Date; left: number }[] = [];
  let paid = 0;
  for (const t of list) {
    if (t.kind === "ISSUE") open.push({ date: t.date, left: Number(t.amount) });
    else paid += Number(t.amount);
  }
  for (const o of open) {
    const used = Math.min(o.left, paid);
    paid -= used;
    if (o.left - used > 0.005) return dateStr(o.date);
  }
  return null;
}
