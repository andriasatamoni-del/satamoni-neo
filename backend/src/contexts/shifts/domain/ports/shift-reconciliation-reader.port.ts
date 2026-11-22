import type { PageRequest } from "../../../../shared/http/list-query.dto";
import type { ShiftOrderLine, ShiftPaymentGroup, ShiftWindow } from "../shift-payment-summary";

export interface ShiftReconciliationReaderPort {
  ordersPage(window: ShiftWindow, page: PageRequest): Promise<{ orders: ShiftOrderLine[]; total: number }>;
  paymentGroups(window: ShiftWindow): Promise<ShiftPaymentGroup[]>;
  userNames(userIds: string[]): Promise<Map<string, string>>;
}

export const SHIFT_RECONCILIATION_READER = Symbol("SHIFT_RECONCILIATION_READER");
