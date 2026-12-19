import { Inject, Injectable } from "@nestjs/common";
import { auditDetail } from "../../../../shared/audit/audit-context";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { EventBusService } from "../../../../shared/events/event-bus.service";
import type { OpeningBalance } from "../../domain/opening-balance.aggregate";
import { StockMovement } from "../../domain/stock-movement.aggregate";
import { OPENING_BALANCE_REPOSITORY, type OpeningBalanceRepositoryPort } from "../../domain/ports/opening-balance-repository.port";
import { INVENTORY_ITEM_REPOSITORY, type InventoryItemRepositoryPort } from "../../domain/ports/inventory-item-repository.port";
import { STOCK_MOVEMENT_REPOSITORY, type StockMovementRepositoryPort } from "../../domain/ports/stock-movement-repository.port";
import { OpeningBalanceAlreadyPostedError, OpeningBalanceNotFoundError } from "../../domain/errors";
import { OpeningBalancePostedEvent } from "../../domain/events/opening-balance-posted.event";
import { loadActiveItems } from "./opening-balance-items";

export const OPENING_BALANCE_REFERENCE = "opening_balance";

export interface PostOpeningBalanceCommand {
  openingBalanceId: string;
  postedBy: string | null;
}

@Injectable()
export class PostOpeningBalanceHandler {
  constructor(
    @Inject(OPENING_BALANCE_REPOSITORY) private readonly documents: OpeningBalanceRepositoryPort,
    @Inject(INVENTORY_ITEM_REPOSITORY) private readonly items: InventoryItemRepositoryPort,
    @Inject(STOCK_MOVEMENT_REPOSITORY) private readonly movements: StockMovementRepositoryPort,
    private readonly eventBus: EventBusService,
    private readonly tx: TransactionService
  ) {}

  async execute(command: PostOpeningBalanceCommand): Promise<OpeningBalance> {
    return this.tx.run(() => this.executeInTransaction(command));
  }

  private async executeInTransaction(command: PostOpeningBalanceCommand): Promise<OpeningBalance> {
    if (!(await this.tx.lockRow("opening_balances", command.openingBalanceId))) throw new OpeningBalanceNotFoundError();
    const document = await this.documents.findById(command.openingBalanceId);
    if (!document) throw new OpeningBalanceNotFoundError();
    document.assertDraft();
    await this.tx.advisoryLock(`inventory-opening-balance:${document.branchId}`);

    const itemIds = document.lines.map((l) => l.inventoryItemId);
    const items = await loadActiveItems(this.items, itemIds);
    const alreadyPosted = await this.documents.listEffectiveItems(document.branchId, itemIds);
    if (alreadyPosted.length > 0) {
      throw new OpeningBalanceAlreadyPostedError(alreadyPosted.map((p) => items.get(p.inventoryItemId)?.name ?? p.inventoryItemId));
    }

    document.post(command.postedBy);

    for (const line of document.lines) {
      if (line.quantity === 0) continue;
      const movement = StockMovement.register({
        inventoryItemId: line.inventoryItemId,
        branchId: document.branchId,
        movementType: "OPENING_BALANCE",
        quantityDelta: line.quantity,
        reason: "رصيد أول المدة",
        referenceType: OPENING_BALANCE_REFERENCE,
        referenceId: document.id,
        performedBy: command.postedBy,
        unitCost: line.unitCost,
      });
      await this.movements.recordMovement(movement, { allowNegativeBalance: true });
      document.assignMovement(line.id, movement.id);

      const item = items.get(line.inventoryItemId)!;
      item.updateUnitCost(line.unitCost);
      await this.items.save(item);
    }

    await this.documents.save(document);
    auditDetail({
      entityType: "opening_balances",
      entityId: document.id,
      branchId: document.branchId,
      before: { status: "DRAFT" },
      after: { status: document.status, totalValue: document.totalValue },
    });

    await this.eventBus.publish(
      new OpeningBalancePostedEvent(document.id, document.branchId, document.balanceDate, document.totalValue, command.postedBy)
    );
    return document;
  }
}
