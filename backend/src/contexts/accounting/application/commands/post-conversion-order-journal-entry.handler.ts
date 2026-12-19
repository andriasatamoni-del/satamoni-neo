import { Inject, Injectable, Logger } from "@nestjs/common";
import { JOURNAL_ENTRY_REPOSITORY, type JournalEntryRepositoryPort } from "../../domain/ports/journal-entry-repository.port";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import type { ConversionOrderCompletedEvent } from "../../../production/domain/events/conversion-order-completed.event";
import { AccountingPostingService } from "../services/accounting-posting.service";
import { POSTING_ROLE } from "../../domain/posting-role";


function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

@Injectable()
export class PostConversionOrderJournalEntryHandler {
  private readonly logger = new Logger(PostConversionOrderJournalEntryHandler.name);

  constructor(
    @Inject(JOURNAL_ENTRY_REPOSITORY) private readonly entries: JournalEntryRepositoryPort,
    @Inject(ACCOUNT_REPOSITORY) private readonly accounts: AccountRepositoryPort,
    private readonly posting: AccountingPostingService
  ) {}

  async handle(event: ConversionOrderCompletedEvent): Promise<void> {
    const needsVariance = Math.abs(round2(event.finishedGoodsValue) - round2(event.rawMaterialValue)) > 0.0000001;
    const acc = await this.posting.requireAccounts(needsVariance ? [POSTING_ROLE.INVENTORY, POSTING_ROLE.PRODUCTION_VARIANCE] : [POSTING_ROLE.INVENTORY], { branchId: event.branchId }, "conversion_order", event.conversionOrderId);
    if (!acc) return;
    const inventoryAccount = acc[POSTING_ROLE.INVENTORY];

    const finishedGoodsValue = round2(event.finishedGoodsValue);
    const rawMaterialValue = round2(event.rawMaterialValue);
    const varianceAmount = round2(finishedGoodsValue - rawMaterialValue);

    const lines: { accountId: string; debit: number; credit: number }[] = [];
    if (finishedGoodsValue > 0) lines.push({ accountId: inventoryAccount.id, debit: finishedGoodsValue, credit: 0 });
    if (rawMaterialValue > 0) lines.push({ accountId: inventoryAccount.id, debit: 0, credit: rawMaterialValue });

    if (Math.abs(varianceAmount) > 0.0000001) {
      const varianceAccount = acc[POSTING_ROLE.PRODUCTION_VARIANCE];
      if (varianceAmount > 0) lines.push({ accountId: varianceAccount.id, debit: 0, credit: varianceAmount });
      else lines.push({ accountId: varianceAccount.id, debit: -varianceAmount, credit: 0 });
    }

    if (lines.length === 0) return;

    const entry = JournalEntry.register({
      companyId: acc.companyId,
      sourceType: "conversion_order",
      sourceId: event.conversionOrderId,
      branchId: event.branchId,
      description: `تصنيع - أمر تحويل #${event.conversionOrderId}`,
      lines,
      createdBy: event.createdBy,
    });
    await this.posting.postOnce(entry);
  }
}
