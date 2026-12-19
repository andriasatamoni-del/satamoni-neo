import { Injectable } from "@nestjs/common";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import type { OrderRegisteredEvent } from "../../../orders/domain/events/order-registered.event";
import { AccountingPostingService } from "../services/accounting-posting.service";
import { POSTING_ROLE } from "../../domain/posting-role";


@Injectable()
export class PostOrderCogsJournalEntryHandler {
  constructor(private readonly posting: AccountingPostingService) {}

  async handle(event: OrderRegisteredEvent, opts?: { entryDate?: Date }): Promise<void> {
    const cost = Math.round(event.costOfGoodsSold * 100) / 100;
    if (cost <= 0) return;

    const acc = await this.posting.requireAccounts([POSTING_ROLE.COGS, POSTING_ROLE.INVENTORY], { branchId: event.branchId }, "order_cogs", event.orderId);
    if (!acc) return;

    const entry = JournalEntry.register({
      companyId: acc.companyId,
      sourceType: "order_cogs",
      sourceId: event.orderId,
      branchId: event.branchId,
      entryDate: opts?.entryDate,
      description: `تكلفة بضاعة مباعة - الطلب ${event.orderId}${event.costIncomplete ? " (تكلفة جزئية: بعض المكونات بدون تكلفة مسجّلة)" : ""}`,
      lines: [
        { accountId: acc[POSTING_ROLE.COGS].id, debit: cost, credit: 0 },
        { accountId: acc[POSTING_ROLE.INVENTORY].id, debit: 0, credit: cost },
      ],
      createdBy: event.createdBy,
    });
    await this.posting.postOnce(entry);
  }
}
