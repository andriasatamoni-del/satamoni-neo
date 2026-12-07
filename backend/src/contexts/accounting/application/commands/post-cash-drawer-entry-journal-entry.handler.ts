import { Injectable, Logger } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { JOURNAL_ENTRY_REPOSITORY, type JournalEntryRepositoryPort } from "../../domain/ports/journal-entry-repository.port";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import type { CashDrawerEntryRegisteredEvent } from "../../../shifts/domain/events/cash-drawer-entry-registered.event";
import { AccountingPostingService } from "../services/accounting-posting.service";
import { POSTING_ROLE } from "../../domain/posting-role";


@Injectable()
export class PostCashDrawerEntryJournalEntryHandler {
  private readonly logger = new Logger(PostCashDrawerEntryJournalEntryHandler.name);

  constructor(
    @Inject(JOURNAL_ENTRY_REPOSITORY) private readonly entries: JournalEntryRepositoryPort,
    @Inject(ACCOUNT_REPOSITORY) private readonly accounts: AccountRepositoryPort,
    private readonly posting: AccountingPostingService
  ) {}

  async handle(event: CashDrawerEntryRegisteredEvent): Promise<void> {
    if (event.amount <= 0) return;

    const debitCode = event.entryType === "EXPENSE" ? POSTING_ROLE.OTHER_OPERATING_EXPENSE : POSTING_ROLE.INVENTORY;
    const acc = await this.posting.requireAccounts([POSTING_ROLE.CASH, debitCode], { branchId: event.branchId }, "cash_drawer_entry", event.entryId);
    if (!acc) return;
    const cashAccount = acc[POSTING_ROLE.CASH];
    const debitAccount = acc[debitCode];

    const entry = JournalEntry.register({
      companyId: acc.companyId,
      sourceType: "cash_drawer_entry",
      sourceId: event.entryId,
      branchId: event.branchId,
      description: `${event.entryType === "EXPENSE" ? "مصروف" : "مشترى"} درج شيفت #${event.shiftId}: ${event.label}`,
      lines: [
        { accountId: debitAccount.id, debit: event.amount, credit: 0 },
        { accountId: cashAccount.id, debit: 0, credit: event.amount },
      ],
      createdBy: event.createdBy,
    });
    await this.posting.postOnce(entry);
  }
}
