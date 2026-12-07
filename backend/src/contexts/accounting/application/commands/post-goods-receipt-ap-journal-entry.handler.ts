import { Inject, Injectable, Logger } from "@nestjs/common";
import { JOURNAL_ENTRY_REPOSITORY, type JournalEntryRepositoryPort } from "../../domain/ports/journal-entry-repository.port";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import type { GoodsReceiptConfirmedEvent } from "../../../procurement/domain/events/goods-receipt-confirmed.event";
import { AccountingPostingService } from "../services/accounting-posting.service";
import { POSTING_ROLE } from "../../domain/posting-role";


@Injectable()
export class PostGoodsReceiptApJournalEntryHandler {
  private readonly logger = new Logger(PostGoodsReceiptApJournalEntryHandler.name);

  constructor(
    @Inject(JOURNAL_ENTRY_REPOSITORY) private readonly entries: JournalEntryRepositoryPort,
    @Inject(ACCOUNT_REPOSITORY) private readonly accounts: AccountRepositoryPort,
    private readonly posting: AccountingPostingService
  ) {}

  async handle(event: GoodsReceiptConfirmedEvent, opts?: { entryDate?: Date }): Promise<void> {
    if (!event.supplierId || event.totalValue <= 0) return;

    const acc = await this.posting.requireAccounts([POSTING_ROLE.INVENTORY, POSTING_ROLE.SUPPLIER_PAYABLE], { branchId: event.branchId }, "goods_receipt", event.goodsReceiptId);
    if (!acc) return;
    const inventoryAccount = acc[POSTING_ROLE.INVENTORY];
    const apAccount = acc[POSTING_ROLE.SUPPLIER_PAYABLE];

    const entry = JournalEntry.register({
      companyId: acc.companyId,
      entryDate: opts?.entryDate,
      sourceType: "goods_receipt",
      sourceId: event.goodsReceiptId,
      branchId: event.branchId,
      description: `قيد استلام بضاعة تلقائي #${event.goodsReceiptId}`,
      lines: [
        { accountId: inventoryAccount.id, debit: event.totalValue, credit: 0 },
        { accountId: apAccount.id, debit: 0, credit: event.totalValue, referenceType: "supplier", referenceId: event.supplierId },
      ],
      createdBy: event.confirmedBy,
    });
    await this.posting.postOnce(entry);
  }
}
