import { Injectable } from "@nestjs/common";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import type { OpeningBalancePostedEvent } from "../../../inventory/domain/events/opening-balance-posted.event";
import type { OpeningBalanceReversedEvent } from "../../../inventory/domain/events/opening-balance-reversed.event";
import { AccountingPostingService } from "../services/accounting-posting.service";

export const INVENTORY_ACCOUNT_CODE = "1400";
export const OPENING_BALANCE_EQUITY_ACCOUNT_CODE = "3300";
export const OPENING_BALANCE_SOURCE_TYPE = "opening_balance";

@Injectable()
export class PostOpeningBalanceJournalEntryHandler {
  constructor(private readonly posting: AccountingPostingService) {}

  async handle(event: OpeningBalancePostedEvent, opts?: { entryDate?: Date }): Promise<void> {
    if (event.totalValue <= 0) return;

    const acc = await this.posting.requireAccounts(
      [INVENTORY_ACCOUNT_CODE, OPENING_BALANCE_EQUITY_ACCOUNT_CODE],
      OPENING_BALANCE_SOURCE_TYPE,
      event.openingBalanceId
    );
    if (!acc) return;

    const entry = JournalEntry.register({
      entryDate: opts?.entryDate ?? event.balanceDate,
      sourceType: OPENING_BALANCE_SOURCE_TYPE,
      sourceId: event.openingBalanceId,
      branchId: event.branchId,
      description: `قيد رصيد أول المدة للمخزون #${event.openingBalanceId}`,
      lines: [
        { accountId: acc[INVENTORY_ACCOUNT_CODE].id, debit: event.totalValue, credit: 0 },
        { accountId: acc[OPENING_BALANCE_EQUITY_ACCOUNT_CODE].id, debit: 0, credit: event.totalValue },
      ],
      createdBy: event.postedBy,
    });
    await this.posting.postOnce(entry);
  }

  async reverse(event: OpeningBalanceReversedEvent): Promise<void> {
    await this.posting.reverseBySource(OPENING_BALANCE_SOURCE_TYPE, event.openingBalanceId, event.reversedBy, `عكس رصيد أول المدة: ${event.reason}`);
  }
}
