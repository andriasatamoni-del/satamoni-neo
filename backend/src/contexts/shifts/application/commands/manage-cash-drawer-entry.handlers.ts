import { Inject, Injectable } from "@nestjs/common";
import type { CashDrawerEntry } from "../../domain/cash-drawer-entry.aggregate";
import { CashDrawerEntryNotFoundError, ShiftNotActiveError, ShiftNotFoundError } from "../../domain/errors";
import { resolveInventoryLines, type CashDrawerEntryItemInput } from "./cash-drawer-entry-lines";
import { INVENTORY_ITEM_REPOSITORY, type InventoryItemRepositoryPort } from "../../../inventory/domain/ports/inventory-item-repository.port";
import { STOCK_MOVEMENT_REPOSITORY, type StockMovementRepositoryPort } from "../../../inventory/domain/ports/stock-movement-repository.port";
import { StockMovement } from "../../../inventory/domain/stock-movement.aggregate";
import { CASHIER_SHIFT_REPOSITORY, type CashierShiftRepositoryPort } from "../../domain/ports/cashier-shift-repository.port";
import { CASH_DRAWER_ENTRY_REPOSITORY, type CashDrawerEntryRepositoryPort } from "../../domain/ports/cash-drawer-entry-repository.port";
import { CashDrawerEntryRegisteredEvent } from "../../domain/events/cash-drawer-entry-registered.event";
import { EventBusService } from "../../../../shared/events/event-bus.service";
import { TransactionService } from "../../../../shared/database/transaction-context";

export interface UpdateCashDrawerEntryCommand {
  shiftId: string;
  entryId: string;
  entryType: string;
  amount?: number;
  label?: string;
  notes?: string | null;
  vendorName?: string | null;
  invoiceNumber?: string | null;
  items?: CashDrawerEntryItemInput[];
}

// الكاشير يعدّل أو يمسح المسودة طول ما الشيفت شغال - بعد التقفيل أو اعتماد المحاسب ممنوع
abstract class DraftEntryCommandBase {
  constructor(
    protected readonly shifts: CashierShiftRepositoryPort,
    protected readonly entries: CashDrawerEntryRepositoryPort,
    protected readonly tx: TransactionService
  ) {}

  protected async loadEditableDraft(shiftId: string, entryId: string): Promise<CashDrawerEntry> {
    await this.tx.lockRow("cashier_shifts", shiftId);
    const shift = await this.shifts.findById(shiftId);
    if (!shift) throw new ShiftNotFoundError();
    if (shift.status !== "ACTIVE") throw new ShiftNotActiveError();
    const entry = await this.entries.findById(entryId);
    if (!entry || entry.shiftId !== shiftId) throw new CashDrawerEntryNotFoundError();
    entry.assertEditable();
    return entry;
  }
}

@Injectable()
export class UpdateCashDrawerEntryHandler extends DraftEntryCommandBase {
  constructor(
    @Inject(CASHIER_SHIFT_REPOSITORY) shifts: CashierShiftRepositoryPort,
    @Inject(CASH_DRAWER_ENTRY_REPOSITORY) entries: CashDrawerEntryRepositoryPort,
    @Inject(INVENTORY_ITEM_REPOSITORY) private readonly inventoryItems: InventoryItemRepositoryPort,
    tx: TransactionService
  ) {
    super(shifts, entries, tx);
  }

  async execute(command: UpdateCashDrawerEntryCommand): Promise<CashDrawerEntry> {
    return this.tx.run(async () => {
      const entry = await this.loadEditableDraft(command.shiftId, command.entryId);
      entry.update({
        entryType: command.entryType,
        amount: command.amount,
        label: command.label,
        notes: command.notes,
        lines: await resolveInventoryLines(this.inventoryItems, command.items),
        vendorName: command.vendorName,
        invoiceNumber: command.invoiceNumber,
      });
      await this.entries.save(entry);
      return entry;
    });
  }
}

@Injectable()
export class DeleteCashDrawerEntryHandler extends DraftEntryCommandBase {
  constructor(
    @Inject(CASHIER_SHIFT_REPOSITORY) shifts: CashierShiftRepositoryPort,
    @Inject(CASH_DRAWER_ENTRY_REPOSITORY) entries: CashDrawerEntryRepositoryPort,
    tx: TransactionService
  ) {
    super(shifts, entries, tx);
  }

  async execute(command: { shiftId: string; entryId: string }): Promise<void> {
    await this.tx.run(async () => {
      const entry = await this.loadEditableDraft(command.shiftId, command.entryId);
      await this.entries.delete(entry.id);
    });
  }
}

// اعتماد المحاسب: هنا بس المشترى بيدخل المخزن والقيد بيترحّل (مدين المصروفات/المخزون - دائن النقدية).
// ينفع والشيفت مفتوح أو مقفول.
@Injectable()
export class ApproveCashDrawerEntryHandler {
  constructor(
    @Inject(CASH_DRAWER_ENTRY_REPOSITORY) private readonly entries: CashDrawerEntryRepositoryPort,
    @Inject(INVENTORY_ITEM_REPOSITORY) private readonly inventoryItems: InventoryItemRepositoryPort,
    @Inject(STOCK_MOVEMENT_REPOSITORY) private readonly movements: StockMovementRepositoryPort,
    private readonly eventBus: EventBusService,
    private readonly tx: TransactionService
  ) {}

  async execute(command: { shiftId: string; entryId: string; approvedBy: string }): Promise<CashDrawerEntry> {
    return this.tx.run(async () => {
      await this.tx.lockRow("cash_drawer_entries", command.entryId); // اعتماد مرتين في نفس اللحظة = واحد بس ينجح
      const entry = await this.entries.findById(command.entryId);
      if (!entry || entry.shiftId !== command.shiftId) throw new CashDrawerEntryNotFoundError();
      entry.approve(command.approvedBy);
      await this.entries.save(entry);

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
            performedBy: command.approvedBy,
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
    });
  }
}
