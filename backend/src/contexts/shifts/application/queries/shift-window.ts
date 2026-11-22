import type { CashierShift } from "../../domain/cashier-shift.aggregate";
import type { ShiftWindow } from "../../domain/shift-payment-summary";

export function shiftWindowOf(shift: CashierShift): ShiftWindow {
  return { branchId: shift.branchId, userId: shift.userId, fromTs: shift.openedAt, toTs: shift.closedAt ?? new Date() };
}
