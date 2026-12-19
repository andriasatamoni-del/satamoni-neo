import { Inject, Injectable } from "@nestjs/common";
import { auditDetail } from "../../../../shared/audit/audit-context";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { OpeningBalance, type OpeningBalanceLineInput } from "../../domain/opening-balance.aggregate";
import { OPENING_BALANCE_REPOSITORY, type OpeningBalanceRepositoryPort } from "../../domain/ports/opening-balance-repository.port";
import { INVENTORY_ITEM_REPOSITORY, type InventoryItemRepositoryPort } from "../../domain/ports/inventory-item-repository.port";
import { OpeningBalanceNotFoundError } from "../../domain/errors";
import { loadActiveItems } from "./opening-balance-items";

export interface OpeningBalanceDraftInput {
  balanceDate: Date;
  notes?: string | null;
  lines: OpeningBalanceLineInput[];
}

export interface CreateOpeningBalanceDraftCommand extends OpeningBalanceDraftInput {
  branchId: string;
  createdBy: string | null;
}

export interface ReviseOpeningBalanceDraftCommand extends OpeningBalanceDraftInput {
  openingBalanceId: string;
}

@Injectable()
export class SaveOpeningBalanceDraftHandler {
  constructor(
    @Inject(OPENING_BALANCE_REPOSITORY) private readonly documents: OpeningBalanceRepositoryPort,
    @Inject(INVENTORY_ITEM_REPOSITORY) private readonly items: InventoryItemRepositoryPort,
    private readonly tx: TransactionService
  ) {}

  async create(command: CreateOpeningBalanceDraftCommand): Promise<OpeningBalance> {
    return this.tx.run(async () => {
      const document = OpeningBalance.draft(command);
      await loadActiveItems(this.items, document.lines.map((l) => l.inventoryItemId));
      await this.documents.save(document);
      auditDetail({ entityType: "opening_balances", entityId: document.id, branchId: document.branchId, after: { status: document.status, totalValue: document.totalValue } });
      return document;
    });
  }

  async revise(command: ReviseOpeningBalanceDraftCommand): Promise<OpeningBalance> {
    return this.tx.run(async () => {
      if (!(await this.tx.lockRow("opening_balances", command.openingBalanceId))) throw new OpeningBalanceNotFoundError();
      const document = await this.documents.findById(command.openingBalanceId);
      if (!document) throw new OpeningBalanceNotFoundError();
      const before = { totalValue: document.totalValue, lineCount: document.lines.length };
      document.reviseDraft(command);
      await loadActiveItems(this.items, document.lines.map((l) => l.inventoryItemId));
      await this.documents.save(document);
      auditDetail({
        entityType: "opening_balances",
        entityId: document.id,
        branchId: document.branchId,
        before,
        after: { totalValue: document.totalValue, lineCount: document.lines.length },
      });
      return document;
    });
  }
}
