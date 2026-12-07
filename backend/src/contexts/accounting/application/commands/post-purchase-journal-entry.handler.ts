import { Inject, Injectable, Logger } from "@nestjs/common";
import { JOURNAL_ENTRY_REPOSITORY, type JournalEntryRepositoryPort } from "../../domain/ports/journal-entry-repository.port";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import type { PurchaseConfirmedEvent } from "../../../purchases/domain/events/purchase-confirmed.event";
import { AccountingPostingService } from "../services/accounting-posting.service";
import { POSTING_ROLE } from "../../domain/posting-role";


@Injectable()
export class PostPurchaseJournalEntryHandler {
  private readonly logger = new Logger(PostPurchaseJournalEntryHandler.name);

  constructor(
    @Inject(JOURNAL_ENTRY_REPOSITORY) private readonly entries: JournalEntryRepositoryPort,
    @Inject(ACCOUNT_REPOSITORY) private readonly accounts: AccountRepositoryPort,
    private readonly posting: AccountingPostingService
  ) {}

  async handle(event: PurchaseConfirmedEvent): Promise<void> {
    if (event.totalValue <= 0) return;

    const acc = await this.posting.requireAccounts([POSTING_ROLE.INVENTORY, POSTING_ROLE.CASH], { branchId: event.branchId }, "purchase", event.purchaseId);
    if (!acc) return;
    const inventoryAccount = acc[POSTING_ROLE.INVENTORY];
    const cashAccount = acc[POSTING_ROLE.CASH];

    const entry = JournalEntry.register({
      companyId: acc.companyId,
      sourceType: "purchase",
      sourceId: event.purchaseId,
      branchId: event.branchId,
      description: `مشترى نقدي - فاتورة #${event.purchaseId}`,
      lines: [
        { accountId: inventoryAccount.id, debit: event.totalValue, credit: 0 },
        { accountId: cashAccount.id, debit: 0, credit: event.totalValue },
      ],
      createdBy: event.confirmedBy,
    });
    await this.posting.postOnce(entry);
  }
}
