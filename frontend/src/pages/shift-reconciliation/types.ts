export type ReconciliationStatus = "PENDING" | "RECONCILED";

export type ShortageResolution = "CASHIER_ADVANCE" | "PURCHASE";

export interface ShiftSummary {
  id: string;
  branchId: string;
  userId: string;
  status: "ACTIVE" | "CLOSED" | "PENDING_REVIEW";
  openedAt: string;
  closedAt: string | null;
  openingCash: number;
  actualCash: number | null;
  expectedCash: number | null;
  cashVariance: number | null;
  closingNotes: string | null;
  cashSales: number;
  cardSales: number;
  otherSales: number;
  orderCount: number;
  cashExpensesTotal: number;
  cashPurchasesTotal: number;
  varianceStatus: string;
  varianceReviewNotes: string | null;
  reconciliationStatus: ReconciliationStatus;
  reconciledAt: string | null;
  reconciliationNotes: string | null;
  shortageAmount: number;
  shortageAdjustmentId: string | null;
  shortageResolution: ShortageResolution | null;
  shortagePurchaseId: string | null;
  cashierName: string | null;
}

export interface ShiftOrderLine {
  orderId: string;
  createdAt: string;
  orderType: string;
  status: string;
  customerName: string | null;
  total: number;
  paidAmount: number | null;
  paymentMethodId: string | null;
  paymentMethodName: string | null;
  methodKind: string | null;
}

export interface ShiftPaymentMethodTotal {
  paymentMethodId: string | null;
  name: string | null;
  kind: string | null;
  orderCount: number;
  total: number;
}

export interface ShiftDrawerEntry {
  id: string;
  entryType: "EXPENSE" | "PURCHASE";
  amount: number;
  label: string;
  notes: string | null;
  createdAt: string;
  vendorName?: string | null;
  invoiceNumber?: string | null;
  lines?: { description: string; unit: string | null; quantity: number; unitPrice: number; lineTotal: number }[];
  status?: "draft" | "approved";
}

export interface ShiftReconciliation {
  shift: ShiftSummary & { reconciledByName: string | null };
  employee: { id: string; name: string } | null;
  methodTotals: ShiftPaymentMethodTotal[];
  countedOrderCount: number;
  cancelledOrderCount: number;
  grandTotal: number;
  drawerEntries: ShiftDrawerEntry[];
  suggestedShortage: number;
}

export const ORDER_TYPE_LABELS: Record<string, string> = {
  dinein: "صالة",
  takeaway: "تيك أواي",
  delivery: "توصيل",
};

export const METHOD_KIND_LABELS: Record<string, string> = {
  cash: "كاش",
  card_or_wallet: "كارت/محفظة",
  credit: "آجل",
};

export function formatMoney(value: number): string {
  return `${value.toLocaleString("ar-EG", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ج`;
}
