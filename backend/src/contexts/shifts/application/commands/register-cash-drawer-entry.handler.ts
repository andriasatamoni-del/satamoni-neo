import { Inject, Injectable } from "@nestjs/common";
import { CashDrawerEntry } from "../../domain/cash-drawer-entry.aggregate";
import { CashDrawerPurchaseItemNotFoundError, ShiftNotActiveError, ShiftNotFoundError } from "../../domain/errors";
import { INVENTORY_ITEM_REPOSITORY, type InventoryItemRepositoryPort } from "../../../inventory/domain/ports/inventory-item-repository.port";
import { STOCK_MOVEMENT_REPOSITORY, type StockMovementRepositoryPort } from "../../../inventory/domain/ports/stock-movement-repository.port";
import { StockMovement } from "../../../inventory/domain/stock-movement.aggregate";
import { CASHIER_SHIFT_REPOSITORY, type CashierShiftRepositoryPort } from "../../domain/ports/cashier-shift-repository.port";
import { CASH_DRAWER_ENTRY_REPOSITORY, type CashDrawerEntryRepositoryPort } from "../../domain/ports/cash-drawer-entry-repository.port";
import { CashDrawerEntryRegisteredEvent } from "../../domain/events/cash-drawer-entry-registered.event";
import { EventBusService } from "../../../../shared/events/event-bus.service";
import { TransactionService } from "../../../../shared/database/transaction-context";

export interface RegisterCashDrawerEntryCommand {
  shiftId: string;
  entryType: string;
  amount?: number;
  label?: string;
  notes?: string | null;
  vendorName?: string | null;
  invoiceNumber?: string | null;
  items?: { description: string; inventoryItemId?: string | null; unit?: string | null; quantity: number; unitPrice: number }[];
  createdBy: string;
}

@Injectable()
export class RegisterCashDrawerEntryHandler {
  constructor(
    @Inject(CASHIER_SHIFT_REPOSITORY) private readonly shifts: CashierShiftRepositoryPort,
    @Inject(CASH_DRAWER_ENTRY_REPOSITORY) private readonly entries: CashDrawerEntryRepositoryPort,
    @Inject(INVENTORY_ITEM_REPOSITORY) private readonly inventoryItems: InventoryItemRepositoryPort,
    @Inject(STOCK_MOVEMENT_REPOSITORY) private readonly movements: StockMovementRepositoryPort,
    private readonly eventBus: EventBusService,
    private readonly tx: TransactionService
  ) {}

  // Phase 3.1: one transaction per business command - the state change, its side effects and the critical event
  // subscribers (accounting posting) commit or roll back together.
  async execute(command: RegisterCashDrawerEntryCommand): Promise<CashDrawerEntry> {
    return this.tx.run(() => this.executeInTransaction(command));
  }

  private async executeInTransaction(command: RegisterCashDrawerEntryCommand): Promise<CashDrawerEntry> {
    const shift = await this.shifts.findById(command.shiftId);
    if (!shift) throw new ShiftNotFoundError();
    if (shift.status !== "ACTIVE") throw new ShiftNotActiveError();

    // بنود مربوطة بأصناف مخزون: لازم تكون مواد خام موجودة، ووحدتها من الصنف نفسه
    const items = [];
    for (const item of command.items ?? []) {
      if (!item.inventoryItemId) {
        items.push(item);
        continue;
      }
      const inventoryItem = await this.inventoryItems.findById(item.inventoryItemId);
      if (!inventoryItem || inventoryItem.itemType !== "raw") throw new CashDrawerPurchaseItemNotFoundError();
      items.push({ ...item, unit: inventoryItem.unit });
    }

    const entry = CashDrawerEntry.register({
      shiftId: shift.id,
      branchId: shift.branchId,
      userId: shift.userId,
      entryType: command.entryType,
      amount: command.amount,
      label: command.label,
      notes: command.notes,
      lines: items,
      vendorName: command.vendorName,
      invoiceNumber: command.invoiceNumber,
      createdBy: command.createdBy,
    });
    await this.entries.save(entry);

    // المشترى بيدخل المخزن فورًا: قيده (مدين المخزون / دائن النقدية) بيتسجل وقت التسجيل نفسه
    if (entry.entryType === "PURCHASE") {
      for (const line of entry.lines) {
        if (!line.inventoryItemId) continue;
        const movement = StockMovement.register({
          inventoryItemId: line.inventoryItemId,
          branchId: entry.branchId,
          movementType: "RECEIPT",
          quantityDelta: line.quantity,
          referenceType: "cash_drawer_entry",
          referenceId: entry.id,
          performedBy: command.createdBy,
          unitCost: line.unitPrice,
        });
        await this.movements.recordMovement(movement, { allowNegativeBalance: true });
        const inventoryItem = await this.inventoryItems.findById(line.inventoryItemId);
        if (inventoryItem) {
          inventoryItem.updateUnitCost(line.unitPrice);
          await this.inventoryItems.save(inventoryItem);
        }
      }
    }

    await this.eventBus.publish(
      new CashDrawerEntryRegisteredEvent(entry.id, entry.shiftId, entry.branchId, entry.entryType, entry.amount, entry.label, entry.createdBy)
    );
    return entry;
  }
}
