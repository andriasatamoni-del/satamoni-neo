import { Inject, Injectable } from "@nestjs/common";
import type { CashierShift } from "../../domain/cashier-shift.aggregate";
import type { CashDrawerEntry } from "../../domain/cash-drawer-entry.aggregate";
import { ShiftNotFoundError } from "../../domain/errors";
import { CASHIER_SHIFT_REPOSITORY, type CashierShiftRepositoryPort } from "../../domain/ports/cashier-shift-repository.port";
import { CASH_DRAWER_ENTRY_REPOSITORY, type CashDrawerEntryRepositoryPort } from "../../domain/ports/cash-drawer-entry-repository.port";
import { SHIFT_RECONCILIATION_READER, type ShiftReconciliationReaderPort } from "../../domain/ports/shift-reconciliation-reader.port";
import { summarizeShiftPayments, type ShiftPaymentSummary } from "../../domain/shift-payment-summary";
import { EMPLOYEE_REPOSITORY, type EmployeeRepositoryPort } from "../../../hr-payroll/domain/ports/employee-repository.port";
import { shiftWindowOf } from "./shift-window";

export interface ShiftReconciliationView {
  shift: CashierShift;
  cashierName: string | null;
  reconciledByName: string | null;
  employee: { id: string; name: string } | null;
  summary: ShiftPaymentSummary;
  drawerEntries: CashDrawerEntry[];
  suggestedShortage: number;
}

@Injectable()
export class GetShiftReconciliationHandler {
  constructor(
    @Inject(CASHIER_SHIFT_REPOSITORY) private readonly shifts: CashierShiftRepositoryPort,
    @Inject(CASH_DRAWER_ENTRY_REPOSITORY) private readonly drawerEntries: CashDrawerEntryRepositoryPort,
    @Inject(SHIFT_RECONCILIATION_READER) private readonly reader: ShiftReconciliationReaderPort,
    @Inject(EMPLOYEE_REPOSITORY) private readonly employees: EmployeeRepositoryPort
  ) {}

  async execute(shiftId: string): Promise<ShiftReconciliationView> {
    const shift = await this.shifts.findById(shiftId);
    if (!shift) throw new ShiftNotFoundError();

    const [paymentGroups, drawerEntries, employee, names] = await Promise.all([
      this.reader.paymentGroups(shiftWindowOf(shift)),
      this.drawerEntries.listByShift(shift.id),
      this.employees.findByUserId(shift.userId),
      this.reader.userNames([shift.userId, ...(shift.reconciledBy ? [shift.reconciledBy] : [])]),
    ]);

    return {
      shift,
      cashierName: names.get(shift.userId) ?? null,
      reconciledByName: shift.reconciledBy ? names.get(shift.reconciledBy) ?? null : null,
      employee: employee ? { id: employee.id, name: employee.name } : null,
      summary: summarizeShiftPayments(paymentGroups),
      drawerEntries,
      suggestedShortage: Math.max(0, Math.round(-(shift.cashVariance ?? 0) * 100) / 100),
    };
  }
}
