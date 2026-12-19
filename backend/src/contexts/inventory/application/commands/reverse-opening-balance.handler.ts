import { Inject, Injectable } from "@nestjs/common";
import { auditDetail } from "../../../../shared/audit/audit-context";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { EventBusService } from "../../../../shared/events/event-bus.service";
import type { OpeningBalance } from "../../domain/opening-balance.aggregate";
import { StockMovement } from "../../domain/stock-movement.aggregate";
import { OPENING_BALANCE_REPOSITORY, type OpeningBalanceRepositoryPort } from "../../domain/ports/opening-balance-repository.port";
import { STOCK_MOVEMENT_REPOSITORY, type StockMovementRepositoryPort } from "../../domain/ports/stock-movement-repository.port";
import { OpeningBalanceNotFoundError } from "../../domain/errors";
import { OpeningBalanceReversedEvent } from "../../domain/events/opening-balance-reversed.event";

export const OPENING_BALANCE_REVERSAL_REFERENCE = "opening_balance_reversal";

export interface ReverseOpeningBalanceCommand {
  openingBalanceId: string;
  reversedBy: string | null;
  reason: string;
}

@Injectable()
export class ReverseOpeningBalanceHandler {
  constructor(
    @Inject(OPENING_BALANCE_REPOSITORY) private readonly documents: OpeningBalanceRepositoryPort,
    @Inject(STOCK_MOVEMENT_REPOSITORY) private readonly movements: StockMovementRepositoryPort,
    private readonly eventBus: EventBusService,
    private readonly tx: TransactionService
  ) {}

  async execute(command: ReverseOpeningBalanceCommand): Promise<OpeningBalance> {
    return this.tx.run(() => this.executeInTransaction(command));
  }

  private async executeInTransaction(command: ReverseOpeningBalanceCommand): Promise<OpeningBalance> {
    if (!(await this.tx.lockRow("opening_balances", command.openingBalanceId))) throw new OpeningBalanceNotFoundError();
    const document = await this.documents.findById(command.openingBalanceId);
    if (!document) throw new OpeningBalanceNotFoundError();

    document.reverse(command.reversedBy, command.reason);

    for (const line of document.lines) {
      if (!line.movementId) continue;
      const movement = StockMovement.register({
        inventoryItemId: line.inventoryItemId,
        branchId: document.branchId,
        movementType: "OPENING_BALANCE",
        quantityDelta: -line.quantity,
        reason: `عكس رصيد أول المدة: ${document.reversalReason}`,
        referenceType: OPENING_BALANCE_REVERSAL_REFERENCE,
        referenceId: document.id,
        performedBy: command.reversedBy,
        unitCost: line.unitCost,
      });
      await this.movements.recordMovement(movement, { allowNegativeBalance: true });
      document.assignReversalMovement(line.id, movement.id);
    }

    await this.documents.save(document);
    auditDetail({
      entityType: "opening_balances",
      entityId: document.id,
      branchId: document.branchId,
      before: { status: "POSTED" },
      after: { status: document.status, reason: document.reversalReason },
    });

    await this.eventBus.publish(new OpeningBalanceReversedEvent(document.id, document.branchId, command.reversedBy, document.reversalReason!));
    return document;
  }
}
