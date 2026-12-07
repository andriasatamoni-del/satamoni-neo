import { Injectable, Logger } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { JOURNAL_ENTRY_REPOSITORY, type JournalEntryRepositoryPort } from "../../domain/ports/journal-entry-repository.port";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import type { OrderRegisteredEvent } from "../../../orders/domain/events/order-registered.event";
import { AccountingPostingService } from "../services/accounting-posting.service";
import { POSTING_ROLE } from "../../domain/posting-role";


@Injectable()
export class PostOrderSaleJournalEntryHandler {
  private readonly logger = new Logger(PostOrderSaleJournalEntryHandler.name);

  constructor(
    @Inject(JOURNAL_ENTRY_REPOSITORY) private readonly entries: JournalEntryRepositoryPort,
    @Inject(ACCOUNT_REPOSITORY) private readonly accounts: AccountRepositoryPort,
    private readonly posting: AccountingPostingService
  ) {}

  async handle(event: OrderRegisteredEvent, opts?: { entryDate?: Date }): Promise<void> {
    if (event.total <= 0) return;

    const acc = await this.posting.requireAccounts([POSTING_ROLE.CASH, POSTING_ROLE.SALES_REVENUE], { branchId: event.branchId }, "order_sale", event.orderId);
    if (!acc) return;
    const cashAccount = acc[POSTING_ROLE.CASH];
    const salesAccount = acc[POSTING_ROLE.SALES_REVENUE];

    const entry = JournalEntry.register({
      companyId: acc.companyId,
      entryDate: opts?.entryDate,
      sourceType: "order_sale",
      sourceId: event.orderId,
      branchId: event.branchId,
      description: `قيد بيع تلقائي للطلب ${event.orderId}`,
      lines: [
        { accountId: cashAccount.id, debit: event.total, credit: 0 },
        { accountId: salesAccount.id, debit: 0, credit: event.total },
      ],
      createdBy: event.createdBy,
    });
    await this.posting.postOnce(entry);
  }
}
