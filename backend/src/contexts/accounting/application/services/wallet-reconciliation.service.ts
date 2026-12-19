import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, gte, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { businessRangeUtc } from "../../../../shared/time/business-date";
import { branches } from "../../../branches/infrastructure/persistence/branches.tables";
import { SATAMONI_COMPANY_ID } from "../../../companies/domain/company";
import { orders } from "../../../orders/infrastructure/persistence/orders.tables";
import { paymentReconciliationRecords, payments } from "../../../payment-control/infrastructure/persistence/payment-control.tables";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { POSTING_ROLE } from "../../domain/posting-role";
import { InvalidPostingAccountError } from "../../domain/errors";
import { journalEntries, journalEntryLines } from "../../infrastructure/persistence/accounting.tables";
import { AccountingPostingService } from "./accounting-posting.service";

export const WALLET_CHANNELS = ["instapay", "orange_cash"] as const;
export type WalletChannel = (typeof WALLET_CHANNELS)[number];

const ROLE_BY_CHANNEL = { instapay: POSTING_ROLE.INSTAPAY, orange_cash: POSTING_ROLE.ORANGE_CASH } as const;
const round2 = (n: number) => Math.round(n * 100) / 100;

export interface WalletReconciliation {
  channel: WalletChannel;
  from: string;
  to: string;
  account: { id: string; code: string; name: string } | null;
  ledger: { opening: number; salesDebits: number; otherDebits: number; credits: number; closing: number };
  system: { count: number; total: number; unmatchedCount: number; unmatchedTotal: number };
  statement: { count: number; total: number; matchedTotal: number; unmatchedCount: number; unmatchedTotal: number };
  /** تحصيلات البرنامج - المترحّل على الحساب من قيود البيع (المفروض صفر) */
  postingGap: number;
  /** تحصيلات البرنامج - إجمالي كشف المحفظة في الفترة */
  statementGap: number;
  transfers: { id: string; date: string; description: string | null; amount: number }[];
}

// مطابقة حساب المحفظة (إنستاباي/أورانج كاش) في دفتر الأستاذ مع تحصيلات البرنامج وكشف المحفظة المستورد،
// وتسجيل تحويل رصيد المحفظة للبنك/الخزنة (مع العمولة) بقيد واحد.
@Injectable()
export class WalletReconciliationService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tx: TransactionService,
    private readonly posting: AccountingPostingService,
    @Inject(ACCOUNT_REPOSITORY) private readonly accountRepo: AccountRepositoryPort
  ) {}

  async report(companyId: string, channel: WalletChannel, from: string, to: string): Promise<WalletReconciliation> {
    const account = await this.posting.resolveAccount(ROLE_BY_CHANNEL[channel], { companyId });
    const fromDate = new Date(`${from}T00:00:00.000Z`);
    const toDate = new Date(`${to}T00:00:00.000Z`);

    const ledger = { opening: 0, salesDebits: 0, otherDebits: 0, credits: 0, closing: 0 };
    const transfers: WalletReconciliation["transfers"] = [];
    if (account) {
      const base = and(
        inArray(journalEntries.status, ["POSTED", "REVERSED"]),
        eq(journalEntries.company_id, companyId),
        eq(journalEntryLines.account_id, account.id)
      );
      const [opening] = await this.db
        .select({ net: sql<string>`coalesce(sum(${journalEntryLines.debit}) - sum(${journalEntryLines.credit}), 0)` })
        .from(journalEntryLines)
        .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journal_entry_id))
        .where(and(base, lt(journalEntries.entry_date, fromDate)));
      const movement = await this.db
        .select({
          isSale: sql<boolean>`${journalEntries.source_type} in ('order_sale', 'payment_adjustment')`,
          debit: sql<string>`coalesce(sum(${journalEntryLines.debit}), 0)`,
          credit: sql<string>`coalesce(sum(${journalEntryLines.credit}), 0)`,
        })
        .from(journalEntryLines)
        .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journal_entry_id))
        .where(and(base, gte(journalEntries.entry_date, fromDate), lte(journalEntries.entry_date, toDate)))
        .groupBy(sql`1`);
      ledger.opening = round2(Number(opening?.net ?? 0));
      for (const m of movement) {
        // قيود البيع وتعديلات الدفع ممكن يكون فيها دائن (إلغاء/تعديل) - بنحسب صافيها كتحصيل
        if (m.isSale) ledger.salesDebits = round2(ledger.salesDebits + Number(m.debit) - Number(m.credit));
        else {
          ledger.otherDebits = round2(ledger.otherDebits + Number(m.debit));
          ledger.credits = round2(ledger.credits + Number(m.credit));
        }
      }
      ledger.closing = round2(ledger.opening + ledger.salesDebits + ledger.otherDebits - ledger.credits);

      const rows = await this.db
        .select({ id: journalEntries.id, date: journalEntries.entry_date, description: journalEntries.description, amount: journalEntryLines.credit })
        .from(journalEntryLines)
        .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journal_entry_id))
        .where(and(base, eq(journalEntries.source_type, "wallet_transfer"), gte(journalEntries.entry_date, fromDate), lte(journalEntries.entry_date, toDate)))
        .orderBy(desc(journalEntries.entry_date));
      for (const r of rows) transfers.push({ id: r.id, date: r.date.toISOString().slice(0, 10), description: r.description, amount: Number(r.amount) });
    }

    // تحصيلات البرنامج على القناة دي (من غير الطلبات الملغية) في الفترة بتاريخ العمل
    const { from: fromTs, toExclusive } = businessRangeUtc(from, to);
    const companyBranches = this.db.select({ id: branches.id }).from(branches).where(eq(branches.company_id, companyId));
    const paid = await this.db
      .select({ id: payments.id, amount: payments.amount })
      .from(payments)
      .innerJoin(orders, eq(orders.id, payments.order_id))
      .where(
        and(
          eq(payments.settlement_channel, channel),
          ne(orders.status, "cancelled"),
          inArray(payments.branch_id, companyBranches),
          gte(payments.locked_at, fromTs),
          lt(payments.locked_at, toExclusive)
        )
      );

    const statementRows = await this.db
      .select({ amount: paymentReconciliationRecords.external_amount, status: paymentReconciliationRecords.match_status, paymentId: paymentReconciliationRecords.matched_payment_id })
      .from(paymentReconciliationRecords)
      .where(
        and(
          eq(paymentReconciliationRecords.source, channel),
          ne(paymentReconciliationRecords.match_status, "IGNORED"),
          gte(paymentReconciliationRecords.external_date, fromDate),
          lte(paymentReconciliationRecords.external_date, toDate),
          companyId === SATAMONI_COMPANY_ID
            ? or(isNull(paymentReconciliationRecords.branch_id), inArray(paymentReconciliationRecords.branch_id, companyBranches))
            : inArray(paymentReconciliationRecords.branch_id, companyBranches)
        )
      );

    const matchedIds = new Set(
      paid.length
        ? (
            await this.db
              .select({ id: paymentReconciliationRecords.matched_payment_id })
              .from(paymentReconciliationRecords)
              .where(and(eq(paymentReconciliationRecords.match_status, "MATCHED"), inArray(paymentReconciliationRecords.matched_payment_id, paid.map((p) => p.id))))
          ).map((r) => r.id)
        : []
    );
    const sum = (xs: { amount: number | string }[]) => round2(xs.reduce((s, x) => s + Number(x.amount), 0));
    const unmatchedPaid = paid.filter((p) => !matchedIds.has(p.id));
    const unmatchedStatement = statementRows.filter((r) => r.status !== "MATCHED");
    const system = { count: paid.length, total: sum(paid), unmatchedCount: unmatchedPaid.length, unmatchedTotal: sum(unmatchedPaid) };
    const statement = {
      count: statementRows.length,
      total: sum(statementRows),
      matchedTotal: sum(statementRows.filter((r) => r.status === "MATCHED")),
      unmatchedCount: unmatchedStatement.length,
      unmatchedTotal: sum(unmatchedStatement),
    };

    return {
      channel,
      from,
      to,
      account: account ? { id: account.id, code: account.code, name: account.name } : null,
      ledger,
      system,
      statement,
      postingGap: account ? round2(system.total - ledger.salesDebits) : system.total,
      statementGap: round2(system.total - statement.total),
      transfers,
    };
  }

  /** تحويل من المحفظة: من حـ/ الحساب المستلم (المبلغ - العمولة) + من حـ/ عمولة الدفع، إلى حـ/ المحفظة (المبلغ). */
  async transfer(input: {
    companyId: string;
    channel: WalletChannel;
    entryDate: Date;
    amount: number;
    fee: number;
    toAccountId: string;
    reference: string | null;
    by: string | null;
  }): Promise<{ entryId: string; balanceAfter: number }> {
    return this.tx.run(async () => {
      const amount = round2(input.amount);
      const fee = round2(input.fee);
      if (amount <= 0) throw new InvalidPostingAccountError("مبلغ التحويل لازم يكون أكبر من صفر");
      if (fee < 0 || fee >= amount) throw new InvalidPostingAccountError("العمولة لازم تكون أقل من مبلغ التحويل");
      const wallet = await this.posting.resolveAccount(ROLE_BY_CHANNEL[input.channel], { companyId: input.companyId });
      if (!wallet) throw new InvalidPostingAccountError("حساب المحفظة مش متربط في دليل الشركة - اربطه من ربط الترحيل التلقائي");
      const to = await this.accountRepo.findById(input.toAccountId);
      if (!to || to.companyId !== input.companyId) throw new InvalidPostingAccountError("الحساب المستلم مش من دليل الشركة دي");
      if (!to.isPostable || !to.isActive) throw new InvalidPostingAccountError(`الحساب ${to.code} لازم يكون تفصيلي وفعّال`);
      if (to.accountType !== "ASSET") throw new InvalidPostingAccountError("التحويل لازم يروح لحساب أصول (بنك أو خزنة)");
      if (to.id === wallet.id) throw new InvalidPostingAccountError("مينفعش تحوّل من المحفظة لنفسها");

      const balance = await this.balanceOn(input.companyId, wallet.id, input.entryDate);
      if (amount > balance + 0.005) throw new InvalidPostingAccountError(`المبلغ أكبر من رصيد المحفظة لحد التاريخ ده (${balance})`);

      const lines = [{ accountId: to.id, debit: round2(amount - fee), credit: 0 }];
      if (fee > 0) {
        const feeAccount = await this.posting.resolveAccount(POSTING_ROLE.CARD_FEES, { companyId: input.companyId });
        if (!feeAccount) throw new InvalidPostingAccountError("حساب عمولة الدفع مش متربط في دليل الشركة");
        lines.push({ accountId: feeAccount.id, debit: fee, credit: 0 });
      }
      lines.push({ accountId: wallet.id, debit: 0, credit: amount });

      const label = input.channel === "instapay" ? "إنستاباي" : "أورانج كاش";
      const entry = JournalEntry.register({
        companyId: input.companyId,
        entryDate: input.entryDate,
        sourceType: "wallet_transfer",
        sourceId: randomUUID(),
        branchId: null,
        description: `تحويل رصيد ${label} إلى ${to.code} - ${to.name}${input.reference ? ` (${input.reference})` : ""}`,
        lines,
        createdBy: input.by,
      });
      await this.posting.postOnce(entry);
      return { entryId: entry.id, balanceAfter: round2(balance - amount) };
    });
  }

  private async balanceOn(companyId: string, accountId: string, asOf: Date): Promise<number> {
    const [row] = await this.db
      .select({ net: sql<string>`coalesce(sum(${journalEntryLines.debit}) - sum(${journalEntryLines.credit}), 0)` })
      .from(journalEntryLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journal_entry_id))
      .where(
        and(
          inArray(journalEntries.status, ["POSTED", "REVERSED"]),
          eq(journalEntries.company_id, companyId),
          eq(journalEntryLines.account_id, accountId),
          lte(journalEntries.entry_date, asOf)
        )
      );
    return round2(Number(row?.net ?? 0));
  }
}

