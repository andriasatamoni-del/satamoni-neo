import { Inject, Injectable } from "@nestjs/common";
import type { CashierShift, ShortageResolution } from "../../domain/cashier-shift.aggregate";
import { CashierHasNoEmployeeError, ShiftNotFoundError, ShortagePurchaseDescriptionRequiredError } from "../../domain/errors";
import { CASHIER_SHIFT_REPOSITORY, type CashierShiftRepositoryPort } from "../../domain/ports/cashier-shift-repository.port";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { businessDate, businessDateString } from "../../../../shared/time/business-date";
import { EMPLOYEE_REPOSITORY, type EmployeeRepositoryPort } from "../../../hr-payroll/domain/ports/employee-repository.port";
import { RegisterPayrollAdjustmentHandler } from "../../../hr-payroll/application/commands/register-payroll-adjustment.handler";
import { RegisterPurchaseHandler } from "../../../purchases/application/commands/register-purchase.handler";
import { EventBusService } from "../../../../shared/events/event-bus.service";
import { ShiftShortageChargedEvent } from "../../domain/events/shift-shortage-charged.event";

export interface ReconcileShiftCommand {
  shiftId: string;
  shortageAmount: number;
  shortageResolution?: ShortageResolution | null;
  purchaseDescription?: string | null;
  notes?: string | null;
  reconciledBy: string;
}

const SHORTAGE_ADJUSTMENT_TYPE = "advance";

@Injectable()
export class ReconcileShiftHandler {
  constructor(
    @Inject(CASHIER_SHIFT_REPOSITORY) private readonly shifts: CashierShiftRepositoryPort,
    @Inject(EMPLOYEE_REPOSITORY) private readonly employees: EmployeeRepositoryPort,
    private readonly registerPayrollAdjustment: RegisterPayrollAdjustmentHandler,
    private readonly registerPurchase: RegisterPurchaseHandler,
    private readonly tx: TransactionService,
    private readonly eventBus: EventBusService
  ) {}

  async execute(command: ReconcileShiftCommand): Promise<CashierShift> {
    return this.tx.run(() => this.executeInTransaction(command));
  }

  private async executeInTransaction(command: ReconcileShiftCommand): Promise<CashierShift> {
    await this.tx.lockRow("cashier_shifts", command.shiftId);
    const shift = await this.shifts.findById(command.shiftId);
    if (!shift) throw new ShiftNotFoundError();

    const amount = Math.round(command.shortageAmount * 100) / 100;
    const resolution = amount > 0 ? command.shortageResolution ?? null : null;
    shift.assertReconcilable(amount, resolution);

    const shortageAdjustmentId = resolution === "CASHIER_ADVANCE" ? await this.chargeShortageToCashier(shift, amount, command) : null;
    const shortagePurchaseId = resolution === "PURCHASE" ? await this.recordShortageAsPurchase(shift, amount, command) : null;

    shift.reconcile({
      reconciledBy: command.reconciledBy,
      notes: command.notes,
      shortageAmount: amount,
      shortageResolution: resolution,
      shortageAdjustmentId,
      shortagePurchaseId,
    });
    await this.shifts.save(shift);
    if (shortageAdjustmentId) {
      await this.eventBus.publish(new ShiftShortageChargedEvent(shift.id, shift.branchId, shortageAdjustmentId, amount, command.reconciledBy));
    }
    return shift;
  }

  private async chargeShortageToCashier(shift: CashierShift, amount: number, command: ReconcileShiftCommand): Promise<string> {
    const employee = await this.employees.findByUserId(shift.userId);
    if (!employee) throw new CashierHasNoEmployeeError();

    const adjustment = await this.registerPayrollAdjustment.execute({
      employeeId: employee.id,
      entryDate: businessDate(),
      adjustmentType: SHORTAGE_ADJUSTMENT_TYPE,
      amount,
      notes: withCommandNotes(`عجز تقفيل شيفت ${shiftLabel(shift)}`, command.notes),
      createdBy: command.reconciledBy,
    });
    return adjustment.id;
  }

  private async recordShortageAsPurchase(shift: CashierShift, amount: number, command: ReconcileShiftCommand): Promise<string> {
    const description = command.purchaseDescription?.trim();
    if (!description) throw new ShortagePurchaseDescriptionRequiredError();

    const purchase = await this.registerPurchase.execute({
      branchId: shift.branchId,
      businessDate: businessDate(shift.openedAt),
      category: description,
      amount,
      notes: withCommandNotes(`مشتريات من درج شيفت ${shiftLabel(shift)} اتسجلت وقت التقفيل المحاسبي`, command.notes),
      initialStatus: "CONFIRMED",
      createdBy: command.reconciledBy,
    });
    return purchase.id;
  }
}

function shiftLabel(shift: CashierShift): string {
  return `${businessDateString(shift.openedAt)} (${shift.id.slice(0, 8)})`;
}

function withCommandNotes(text: string, notes?: string | null): string {
  return notes ? `${text} - ${notes}` : text;
}
