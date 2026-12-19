import { Injectable } from "@nestjs/common";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import type { OpeningBalancePostedEvent } from "../../../inventory/domain/events/opening-balance-posted.event";
import type { OpeningBalanceReversedEvent } from "../../../inventory/domain/events/opening-balance-reversed.event";
import { AccountingPostingService } from "../services/accounting-posting.service";
import { POSTING_ROLE } from "../../domain/posting-role";

export const OPENING_BALANCE_SOURCE_TYPE = "opening_balance";

@Injectable()
export class PostOpeningBalanceJournalEntryHandler {
  constructor(private readonly posting: AccountingPostingService) {}

  async handle(event: OpeningBalancePostedEvent, opts?: { entryDate?: Date }): Promise<void> {
    if (event.totalValue <= 0) return;

    const acc = await this.posting.requireAccounts(
      [POSTING_ROLE.INVENTORY, POSTING_ROLE.OPENING_BALANCE_EQUITY],
      { branchId: event.branchId },
      OPENING_BALANCE_SOURCE_TYPE,
      event.openingBalanceId
    );
    if (!acc) return;

    const entry = JournalEntry.register({
      companyId: acc.companyId,
      entryDate: opts?.entryDate ?? event.balanceDate,
      sourceType: OPENING_BALANCE_SOURCE_TYPE,
      sourceId: event.openingBalanceId,
      branchId: event.branchId,
      description: `قيد رصيد أول المدة للمخزون #${event.openingBalanceId}`,
      lines: [
        { accountId: acc[POSTING_ROLE.INVENTORY].id, debit: event.totalValue, credit: 0 },
        { accountId: acc[POSTING_ROLE.OPENING_BALANCE_EQUITY].id, debit: 0, credit: event.totalValue },
      ],
      createdBy: event.postedBy,
    });
    await this.posting.postOnce(entry);
  }

  async reverse(event: OpeningBalanceReversedEvent): Promise<void> {
    await this.posting.reverseBySource(OPENING_BALANCE_SOURCE_TYPE, event.openingBalanceId, event.reversedBy, `عكس رصيد أول المدة: ${event.reason}`);
  }
}
