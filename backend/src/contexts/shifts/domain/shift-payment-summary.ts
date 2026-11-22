export interface ShiftWindow {
  branchId: string;
  userId: string;
  fromTs: Date;
  toTs: Date;
}

export interface ShiftOrderLine {
  orderId: string;
  createdAt: Date;
  orderType: string;
  status: string;
  customerName: string | null;
  total: number;
  paidAmount: number | null;
  paymentMethodId: string | null;
  paymentMethodName: string | null;
  methodKind: string | null;
}

export interface ShiftPaymentGroup {
  cancelled: boolean;
  paymentMethodId: string | null;
  name: string | null;
  kind: string | null;
  orderCount: number;
  total: number;
}

export interface ShiftPaymentMethodTotal {
  paymentMethodId: string | null;
  name: string | null;
  kind: string | null;
  orderCount: number;
  total: number;
}

export interface ShiftPaymentSummary {
  methodTotals: ShiftPaymentMethodTotal[];
  countedOrderCount: number;
  cancelledOrderCount: number;
  grandTotal: number;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

export function summarizeShiftPayments(groups: ShiftPaymentGroup[]): ShiftPaymentSummary {
  const byMethod = new Map<string, ShiftPaymentMethodTotal>();
  let countedOrderCount = 0;
  let cancelledOrderCount = 0;
  let grandTotal = 0;

  for (const group of groups) {
    if (group.cancelled) {
      cancelledOrderCount += group.orderCount;
      continue;
    }
    const key = group.paymentMethodId ?? "";
    const bucket = byMethod.get(key) ?? { paymentMethodId: group.paymentMethodId, name: group.name, kind: group.kind, orderCount: 0, total: 0 };
    bucket.orderCount += group.orderCount;
    bucket.total = roundMoney(bucket.total + group.total);
    byMethod.set(key, bucket);
    countedOrderCount += group.orderCount;
    grandTotal = roundMoney(grandTotal + group.total);
  }

  const methodTotals = [...byMethod.values()].sort((a, b) => b.total - a.total);
  return { methodTotals, countedOrderCount, cancelledOrderCount, grandTotal };
}
