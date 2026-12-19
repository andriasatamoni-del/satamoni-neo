import { Inject, Injectable } from "@nestjs/common";
import { CashDrawerEntry } from "../../domain/cash-drawer-entry.aggregate";
import { ShiftNotActiveError, ShiftNotFoundError } from "../../domain/errors";
import { resolveInventoryLines } from "./cash-drawer-entry-lines";
import { INVENTORY_ITEM_REPOSITORY, type InventoryItemRepositoryPort } from "../../../inventory/domain/ports/inventory-item-repository.port";
import { CASHIER_SHIFT_REPOSITORY, type CashierShiftRepositoryPort } from "../../domain/ports/cashier-shift-repository.port";
import { CASH_DRAWER_ENTRY_REPOSITORY, type CashDrawerEntryRepositoryPort } from "../../domain/ports/cash-drawer-entry-repository.port";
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
    private readonly tx: TransactionService
  ) {}

  // الكاشير بيسجّل مسودة بس - بتتخصم من كاش الدرج المتوقع، والمحاسب يعتمدها بعدين
  async execute(command: RegisterCashDrawerEntryCommand): Promise<CashDrawerEntry> {
    return this.tx.run(() => this.executeInTransaction(command));
  }

  private async executeInTransaction(command: RegisterCashDrawerEntryCommand): Promise<CashDrawerEntry> {
    await this.tx.lockRow("cashier_shifts", command.shiftId); // التسجيل مايتداخلش مع تقفيل الشيفت
    const shift = await this.shifts.findById(command.shiftId);
    if (!shift) throw new ShiftNotFoundError();
    if (shift.status !== "ACTIVE") throw new ShiftNotActiveError();

    const items = await resolveInventoryLines(this.inventoryItems, command.items);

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

    // مسودة: القيد المحاسبي ودخول المخزن بيحصلوا لما المحاسب يعتمد (ApproveCashDrawerEntryHandler)
    return entry;
  }
}
