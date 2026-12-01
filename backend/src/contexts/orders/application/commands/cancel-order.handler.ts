import { Inject, Injectable } from "@nestjs/common";
import { Order } from "../../domain/order.aggregate";
import { ORDER_REPOSITORY, type OrderRepositoryPort } from "../../domain/ports/order-repository.port";
import { OrderNotFoundError } from "../../domain/errors";
import {
  STOCK_MOVEMENT_REPOSITORY,
  type StockMovementRepositoryPort,
} from "../../../inventory/domain/ports/stock-movement-repository.port";
import { StockMovement } from "../../../inventory/domain/stock-movement.aggregate";
import { EventBusService } from "../../../../shared/events/event-bus.service";
import { OrderCancelledEvent } from "../../domain/events/order-cancelled.event";
import { TransactionService } from "../../../../shared/database/transaction-context";

export interface CancelOrderCommand {
  orderId: string;
  reason: string;
  cancelledBy?: string | null;
}

@Injectable()
export class CancelOrderHandler {
  constructor(
    @Inject(ORDER_REPOSITORY) private readonly orders: OrderRepositoryPort,
    @Inject(STOCK_MOVEMENT_REPOSITORY) private readonly movements: StockMovementRepositoryPort,
    private readonly eventBus: EventBusService,
    private readonly tx: TransactionService
  ) {}

  async execute(command: CancelOrderCommand): Promise<Order> {
    return this.tx.run(() => this.executeInTransaction(command));
  }

  private async executeInTransaction(command: CancelOrderCommand): Promise<Order> {
    if (!(await this.tx.lockRow("orders", command.orderId))) throw new OrderNotFoundError();
    const order = await this.orders.findById(command.orderId);
    if (!order) throw new OrderNotFoundError();
    order.cancel({ reason: command.reason, cancelledBy: command.cancelledBy ?? null });

    const consumed = await this.movements.listByReference("order", order.id);
    const alreadyRestored = await this.movements.listByReference("order_cancellation", order.id);

    const outstanding = new Map<string, { quantity: number; totalCost: number | null }>();
    for (const m of consumed) {
      if (m.movementType !== "CONSUMPTION") continue;
      const cur = outstanding.get(m.inventoryItemId) ?? { quantity: 0, totalCost: 0 };
      cur.quantity += -m.quantityDelta;
      cur.totalCost = cur.totalCost === null || m.totalCost === null ? null : cur.totalCost + m.totalCost;
      outstanding.set(m.inventoryItemId, cur);
    }
    for (const m of alreadyRestored) {
      const cur = outstanding.get(m.inventoryItemId);
      if (cur) {
        cur.quantity -= m.quantityDelta;
        if (cur.totalCost !== null && m.totalCost !== null) cur.totalCost -= m.totalCost;
      }
    }

    await this.orders.save(order);

    const sorted = [...outstanding.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    for (const [ingredientItemId, rest] of sorted) {
      if (rest.quantity <= 0.0000001) continue;
      const movement = StockMovement.register({
        inventoryItemId: ingredientItemId,
        branchId: order.branchId,
        movementType: "ADJUSTMENT",
        quantityDelta: rest.quantity,
        referenceType: "order_cancellation",
        referenceId: order.id,
        performedBy: command.cancelledBy,
        unitCost: rest.totalCost !== null ? rest.totalCost / rest.quantity : null,
      });
      await this.movements.recordMovement(movement, { allowNegativeBalance: true });
    }

    await this.eventBus.publish(new OrderCancelledEvent(order.id, order.branchId, order.total, command.cancelledBy ?? null));

    return order;
  }
}
