import { CashierShift } from "../../../src/contexts/shifts/domain/cashier-shift.aggregate";
import {
  InvalidShortageAmountError,
  ShiftAlreadyReconciledError,
  ShiftNotClosedError,
  ShortageResolutionRequiredError,
} from "../../../src/contexts/shifts/domain/errors";
import { summarizeShiftPayments, type ShiftPaymentGroup } from "../../../src/contexts/shifts/domain/shift-payment-summary";

function closedShift(actualCash: number, cashSales: number): CashierShift {
  const shift = CashierShift.register({ branchId: "b1", userId: "u1", openingCash: 100 });
  shift.close({
    actualCash,
    financials: { cashSales, cardSales: 0, otherSales: 0, orderCount: 0, cashExpensesTotal: 0, cashPurchasesTotal: 0 },
    closedBy: "u1",
  });
  return shift;
}

function group(overrides: Partial<ShiftPaymentGroup>): ShiftPaymentGroup {
  return { cancelled: false, paymentMethodId: null, name: null, kind: null, orderCount: 1, total: 0, ...overrides };
}

describe("CashierShift reconciliation", () => {
  it("starts as PENDING and becomes RECONCILED with the recorded shortage", () => {
    const shift = closedShift(290, 200);
    expect(shift.reconciliationStatus).toBe("PENDING");
    shift.reconcile({ reconciledBy: "acc", notes: "ok", shortageAmount: 10, shortageResolution: "CASHIER_ADVANCE", shortageAdjustmentId: "adj-1" });
    expect(shift.reconciliationStatus).toBe("RECONCILED");
    expect(shift.shortageAmount).toBe(10);
    expect(shift.shortageResolution).toBe("CASHIER_ADVANCE");
    expect(shift.shortageAdjustmentId).toBe("adj-1");
    expect(shift.shortagePurchaseId).toBeNull();
    expect(shift.reconciledBy).toBe("acc");
    expect(shift.reconciledAt).toBeInstanceOf(Date);
  });

  it("records a shortage settled as a purchase", () => {
    const shift = closedShift(290, 200);
    shift.reconcile({ reconciledBy: "acc", shortageAmount: 10, shortageResolution: "PURCHASE", shortagePurchaseId: "p-1" });
    expect(shift.shortageResolution).toBe("PURCHASE");
    expect(shift.shortagePurchaseId).toBe("p-1");
    expect(shift.shortageAdjustmentId).toBeNull();
  });

  it("requires a resolution when there is a shortage", () => {
    const shift = closedShift(290, 200);
    expect(() => shift.reconcile({ reconciledBy: "acc", shortageAmount: 10 })).toThrow(ShortageResolutionRequiredError);
  });

  it("drops the resolution when nothing is missing", () => {
    const shift = closedShift(300, 200);
    shift.reconcile({ reconciledBy: "acc", shortageAmount: 0, shortageResolution: "PURCHASE", shortagePurchaseId: "p-1" });
    expect(shift.shortageResolution).toBeNull();
    expect(shift.shortagePurchaseId).toBeNull();
  });

  it("rejects an active shift", () => {
    const shift = CashierShift.register({ branchId: "b1", userId: "u1", openingCash: 100 });
    expect(() => shift.reconcile({ reconciledBy: "acc", shortageAmount: 0, shortageAdjustmentId: null })).toThrow(ShiftNotClosedError);
  });

  it("rejects a shift still pending variance review", () => {
    const shift = closedShift(0, 500);
    expect(shift.status).toBe("PENDING_REVIEW");
    expect(() => shift.reconcile({ reconciledBy: "acc", shortageAmount: 0, shortageAdjustmentId: null })).toThrow(ShiftNotClosedError);
  });

  it("rejects reconciling twice", () => {
    const shift = closedShift(300, 200);
    shift.reconcile({ reconciledBy: "acc", shortageAmount: 0, shortageAdjustmentId: null });
    expect(() => shift.reconcile({ reconciledBy: "acc", shortageAmount: 0, shortageAdjustmentId: null })).toThrow(ShiftAlreadyReconciledError);
  });

  it("rejects a negative shortage", () => {
    const shift = closedShift(300, 200);
    expect(() => shift.reconcile({ reconciledBy: "acc", shortageAmount: -1, shortageAdjustmentId: null })).toThrow(InvalidShortageAmountError);
  });
});

describe("summarizeShiftPayments", () => {
  it("totals each payment method and leaves cancelled orders out", () => {
    const summary = summarizeShiftPayments([
      group({ paymentMethodId: "cash", name: "كاش", kind: "cash", orderCount: 2, total: 150.3 }),
      group({ paymentMethodId: "visa", name: "فيزا", kind: "card_or_wallet", orderCount: 1, total: 300 }),
      group({ cancelled: true, paymentMethodId: "visa", name: "فيزا", kind: "card_or_wallet", orderCount: 1, total: 999 }),
      group({ cancelled: true, paymentMethodId: "cash", name: "كاش", kind: "cash", orderCount: 2, total: 40 }),
      group({ orderCount: 1, total: 20 }),
    ]);

    expect(summary.methodTotals).toEqual([
      { paymentMethodId: "visa", name: "فيزا", kind: "card_or_wallet", orderCount: 1, total: 300 },
      { paymentMethodId: "cash", name: "كاش", kind: "cash", orderCount: 2, total: 150.3 },
      { paymentMethodId: null, name: null, kind: null, orderCount: 1, total: 20 },
    ]);
    expect(summary.countedOrderCount).toBe(4);
    expect(summary.cancelledOrderCount).toBe(3);
    expect(summary.grandTotal).toBe(470.3);
  });
});
