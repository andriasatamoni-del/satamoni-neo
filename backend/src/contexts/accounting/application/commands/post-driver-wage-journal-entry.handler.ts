import { Injectable, Logger } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { JOURNAL_ENTRY_REPOSITORY, type JournalEntryRepositoryPort } from "../../domain/ports/journal-entry-repository.port";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import type { DriverAttendanceShiftClosedEvent } from "../../../delivery/domain/events/driver-attendance-shift-closed.event";
import { AccountingPostingService } from "../services/accounting-posting.service";
import { POSTING_ROLE } from "../../domain/posting-role";


@Injectable()
export class PostDriverWageJournalEntryHandler {
  private readonly logger = new Logger(PostDriverWageJournalEntryHandler.name);

  constructor(
    @Inject(JOURNAL_ENTRY_REPOSITORY) private readonly entries: JournalEntryRepositoryPort,
    @Inject(ACCOUNT_REPOSITORY) private readonly accounts: AccountRepositoryPort,
    private readonly posting: AccountingPostingService
  ) {}

  async handle(event: DriverAttendanceShiftClosedEvent): Promise<void> {
    if (event.totalPay <= 0) return;

    const acc = await this.posting.requireAccounts([POSTING_ROLE.OTHER_OPERATING_EXPENSE, POSTING_ROLE.CASH], { branchId: event.branchId }, "driver_attendance_shift", event.shiftId);
    if (!acc) return;
    const expenseAccount = acc[POSTING_ROLE.OTHER_OPERATING_EXPENSE];
    const cashAccount = acc[POSTING_ROLE.CASH];

    const entry = JournalEntry.register({
      companyId: acc.companyId,
      sourceType: "driver_attendance_shift",
      sourceId: event.shiftId,
      branchId: event.branchId,
      description: `أجر + بونص شيفت سائق #${event.shiftId}`,
      lines: [
        { accountId: expenseAccount.id, debit: event.totalPay, credit: 0 },
        { accountId: cashAccount.id, debit: 0, credit: event.totalPay },
      ],
      createdBy: event.closedBy,
    });
    await this.posting.postOnce(entry);
  }
}
