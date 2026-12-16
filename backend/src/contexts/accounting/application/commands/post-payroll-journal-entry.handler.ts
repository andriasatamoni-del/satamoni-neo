import { Injectable, Logger, Inject } from "@nestjs/common";
import { JOURNAL_ENTRY_REPOSITORY, type JournalEntryRepositoryPort } from "../../domain/ports/journal-entry-repository.port";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import type { PayrollRunApprovedEvent } from "../../../hr-payroll/domain/events/payroll-run-approved.event";
import { AccountingPostingService } from "../services/accounting-posting.service";
import { POSTING_ROLE } from "../../domain/posting-role";
import { and, eq, sql } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { payrollAdjustments } from "../../../hr-payroll/infrastructure/persistence/hr-payroll.tables";
import { journalEntries } from "../../infrastructure/persistence/accounting.tables";
import { SHIFT_SHORTAGE_ADVANCE_SOURCE } from "./post-shift-shortage-advance-journal-entry.handler";


@Injectable()
export class PostPayrollJournalEntryHandler {
  private readonly logger = new Logger(PostPayrollJournalEntryHandler.name);

  constructor(
    @Inject(JOURNAL_ENTRY_REPOSITORY) private readonly entries: JournalEntryRepositoryPort,
    @Inject(ACCOUNT_REPOSITORY) private readonly accounts: AccountRepositoryPort,
    private readonly posting: AccountingPostingService,
    @Inject(DATABASE) private readonly db: Database
  ) {}

  async handle(event: PayrollRunApprovedEvent, opts?: { entryDate?: Date }): Promise<void> {
    if (event.totalNetPay <= 0) return;

    // سلف عجز الشيفتات اللي اترحّلت مدين على سلف العاملين: بتتخصم من المرتب فتقفل حساب السلفة، والمصروف بيتسجّل
    // بالمرتب كامل (الصافي + السلفة). باقي السلف (اللي مالهاش قيد صرف) فاضلة زي ما هي جوه الصافي.
    const advancesToSettle = await this.postedShortageAdvances(event.payrollRunId);
    const roles = advancesToSettle > 0
      ? [POSTING_ROLE.SALARIES_EXPENSE, POSTING_ROLE.SALARIES_PAYABLE, POSTING_ROLE.EMPLOYEE_ADVANCES]
      : [POSTING_ROLE.SALARIES_EXPENSE, POSTING_ROLE.SALARIES_PAYABLE];
    const acc = await this.posting.requireAccounts(roles, {}, "payroll_run", event.payrollRunId);
    if (!acc) return;
    const expenseAccount = acc[POSTING_ROLE.SALARIES_EXPENSE];
    const payableAccount = acc[POSTING_ROLE.SALARIES_PAYABLE];
    const netPay = round2(event.totalNetPay);
    const lines = [
      { accountId: expenseAccount.id, debit: round2(netPay + advancesToSettle), credit: 0 },
      { accountId: payableAccount.id, debit: 0, credit: netPay },
    ];
    if (advancesToSettle > 0) {
      lines.push({ accountId: (acc as Record<string, { id: string }>)[POSTING_ROLE.EMPLOYEE_ADVANCES].id, debit: 0, credit: advancesToSettle });
    }

    const entry = JournalEntry.register({
      companyId: acc.companyId,
      entryDate: opts?.entryDate,
      sourceType: "payroll_run",
      sourceId: event.payrollRunId,
      description: `قيد رواتب تلقائي لشهر ${event.month}/${event.year}`,
      lines,
      createdBy: event.approvedBy,
    });
    await this.posting.postOnce(entry);
  }

  private async postedShortageAdvances(payrollRunId: string): Promise<number> {
    const [row] = await this.db
      .select({ total: sql<string>`coalesce(sum(${payrollAdjustments.amount}), 0)` })
      .from(payrollAdjustments)
      .innerJoin(
        journalEntries,
        and(
          eq(journalEntries.source_type, SHIFT_SHORTAGE_ADVANCE_SOURCE),
          eq(journalEntries.source_id, sql`${payrollAdjustments.id}::text`),
          eq(journalEntries.status, "POSTED")
        )
      )
      .where(
        and(
          eq(payrollAdjustments.payroll_run_id, payrollRunId),
          eq(payrollAdjustments.adjustment_type, "advance"),
          eq(payrollAdjustments.status, "ACTIVE")
        )
      );
    return round2(Number(row?.total ?? 0));
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
