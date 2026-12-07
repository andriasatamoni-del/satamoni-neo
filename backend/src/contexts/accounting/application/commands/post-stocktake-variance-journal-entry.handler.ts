import { Injectable, Logger } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { JOURNAL_ENTRY_REPOSITORY, type JournalEntryRepositoryPort } from "../../domain/ports/journal-entry-repository.port";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import type { StocktakeCommittedEvent } from "../../../inventory/domain/events/stocktake-committed.event";
import { AccountingPostingService } from "../services/accounting-posting.service";
import { POSTING_ROLE } from "../../domain/posting-role";


@Injectable()
export class PostStocktakeVarianceJournalEntryHandler {
  private readonly logger = new Logger(PostStocktakeVarianceJournalEntryHandler.name);

  constructor(
    @Inject(JOURNAL_ENTRY_REPOSITORY) private readonly entries: JournalEntryRepositoryPort,
    @Inject(ACCOUNT_REPOSITORY) private readonly accounts: AccountRepositoryPort,
    private readonly posting: AccountingPostingService
  ) {}

  async handle(event: StocktakeCommittedEvent): Promise<void> {
    const chargeCodes = [...new Set(event.lines.map((l) => l.chargeAccountCode))];
    const roles = await this.posting.requireAccounts([POSTING_ROLE.INVENTORY], { branchId: event.branchId }, "stock_count", event.stocktakeId);
    if (!roles) return;
    const acc = await this.posting.requireAccountCodes(chargeCodes, { companyId: roles.companyId }, "stock_count", event.stocktakeId);
    if (!acc) return;
    const inventoryAccount = roles[POSTING_ROLE.INVENTORY];

    for (const line of event.lines) {
      const chargeAccount = acc[line.chargeAccountCode];

      const amount = Math.round(Math.abs(line.varianceValue) * 100) / 100;
      const isIncrease = line.varianceQuantity > 0;
      const entry = JournalEntry.register({
        companyId: roles.companyId,
        sourceType: "stock_count",
        sourceId: line.inventoryMovementId,
        branchId: event.branchId,
        description: `فرق جرد فعلي #${event.stocktakeId}`,
        lines: isIncrease
          ? [
              { accountId: inventoryAccount.id, debit: amount, credit: 0 },
              { accountId: chargeAccount.id, debit: 0, credit: amount },
            ]
          : [
              { accountId: chargeAccount.id, debit: amount, credit: 0 },
              { accountId: inventoryAccount.id, debit: 0, credit: amount },
            ],
        createdBy: event.createdBy,
      });
      await this.posting.postOnce(entry);
    }
  }
}
