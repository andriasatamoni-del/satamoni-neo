import { Injectable, Logger } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { JOURNAL_ENTRY_REPOSITORY, type JournalEntryRepositoryPort } from "../../domain/ports/journal-entry-repository.port";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import type { ShiftClosedEvent } from "../../../shifts/domain/events/shift-closed.event";
import { AccountingPostingService } from "../services/accounting-posting.service";
import { POSTING_ROLE } from "../../domain/posting-role";


@Injectable()
export class PostShiftVarianceJournalEntryHandler {
  private readonly logger = new Logger(PostShiftVarianceJournalEntryHandler.name);

  constructor(
    @Inject(JOURNAL_ENTRY_REPOSITORY) private readonly entries: JournalEntryRepositoryPort,
    @Inject(ACCOUNT_REPOSITORY) private readonly accounts: AccountRepositoryPort,
    private readonly posting: AccountingPostingService
  ) {}

  async handle(event: ShiftClosedEvent): Promise<void> {
    if (event.cashVariance === 0) return;

    const acc = await this.posting.requireAccounts([POSTING_ROLE.CASH, POSTING_ROLE.CASH_VARIANCE], { branchId: event.branchId }, "shift_variance", event.shiftId);
    if (!acc) return;
    const cashAccount = acc[POSTING_ROLE.CASH];
    const varianceAccount = acc[POSTING_ROLE.CASH_VARIANCE];

    const amount = Math.round(Math.abs(event.cashVariance) * 100) / 100;
    const surplus = event.cashVariance > 0;
    const entry = JournalEntry.register({
      companyId: acc.companyId,
      sourceType: "shift_variance",
      sourceId: event.shiftId,
      branchId: event.branchId,
      description: `فرق كاش شيفت #${event.shiftId} - ${surplus ? "زيادة" : "عجز"}`,
      lines: surplus
        ? [
            { accountId: cashAccount.id, debit: amount, credit: 0 },
            { accountId: varianceAccount.id, debit: 0, credit: amount },
          ]
        : [
            { accountId: varianceAccount.id, debit: amount, credit: 0 },
            { accountId: cashAccount.id, debit: 0, credit: amount },
          ],
      createdBy: event.closedBy,
    });
    await this.posting.postOnce(entry);
  }
}
