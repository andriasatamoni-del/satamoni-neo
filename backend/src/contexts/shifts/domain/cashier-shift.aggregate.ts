import { randomUUID } from "node:crypto";
import {
  InvalidCashAmountError,
  InvalidShortageAmountError,
  ShiftAlreadyReconciledError,
  ShiftNotActiveError,
  ShiftNotClosedError,
  ShiftNotPendingReviewError,
  ShortageResolutionRequiredError,
} from "./errors";

export const SHIFT_STATUSES = ["ACTIVE", "CLOSED", "PENDING_REVIEW"] as const;
export type ShiftStatus = (typeof SHIFT_STATUSES)[number];

export const VARIANCE_STATUSES = ["NONE", "PENDING_REVIEW", "APPROVED", "ACKNOWLEDGED"] as const;
export type VarianceStatus = (typeof VARIANCE_STATUSES)[number];

export const RECONCILIATION_STATUSES = ["PENDING", "RECONCILED"] as const;
export type ReconciliationStatus = (typeof RECONCILIATION_STATUSES)[number];

export const SHORTAGE_RESOLUTIONS = ["CASHIER_ADVANCE", "PURCHASE"] as const;
export type ShortageResolution = (typeof SHORTAGE_RESOLUTIONS)[number];

export const VARIANCE_ACK_THRESHOLD_EGP = 20;

export interface ShiftFinancials {
  cashSales: number;
  cardSales: number;
  otherSales: number;
  orderCount: number;
  cashExpensesTotal: number;
  cashPurchasesTotal: number;
}

export interface CashierShiftProps {
  branchId: string;
  userId: string;
  status: ShiftStatus;
  openedAt: Date;
  openingCash: number;
  openingNotes: string | null;
  closedAt: Date | null;
  closedBy: string | null;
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
  varianceStatus: VarianceStatus;
  varianceReviewedBy: string | null;
  varianceReviewedAt: Date | null;
  varianceReviewNotes: string | null;
  reconciliationStatus: ReconciliationStatus;
  reconciledBy: string | null;
  reconciledAt: Date | null;
  reconciliationNotes: string | null;
  shortageAmount: number;
  shortageAdjustmentId: string | null;
  shortageResolution: ShortageResolution | null;
  shortagePurchaseId: string | null;
}

export class CashierShift {
  private constructor(
    public readonly id: string,
    private props: CashierShiftProps
  ) {}

  static register(input: { branchId: string; userId: string; openingCash: number; openingNotes?: string | null }): CashierShift {
    if (input.openingCash < 0 || Number.isNaN(input.openingCash)) throw new InvalidCashAmountError();
    const now = new Date();
    return new CashierShift(randomUUID(), {
      branchId: input.branchId,
      userId: input.userId,
      status: "ACTIVE",
      openedAt: now,
      openingCash: input.openingCash,
      openingNotes: input.openingNotes ?? null,
      closedAt: null,
      closedBy: null,
      actualCash: null,
      expectedCash: null,
      cashVariance: null,
      closingNotes: null,
      cashSales: 0,
      cardSales: 0,
      otherSales: 0,
      orderCount: 0,
      cashExpensesTotal: 0,
      cashPurchasesTotal: 0,
      varianceStatus: "NONE",
      varianceReviewedBy: null,
      varianceReviewedAt: null,
      varianceReviewNotes: null,
      reconciliationStatus: "PENDING",
      reconciledBy: null,
      reconciledAt: null,
      reconciliationNotes: null,
      shortageAmount: 0,
      shortageAdjustmentId: null,
      shortageResolution: null,
      shortagePurchaseId: null,
    });
  }

  static reconstitute(id: string, props: CashierShiftProps): CashierShift {
    return new CashierShift(id, props);
  }

  close(input: {
    actualCash: number;
    financials: ShiftFinancials;
    closingNotes?: string | null;
    closedBy: string;
    varianceAckThresholdEgp?: number;
  }): void {
    if (this.props.status !== "ACTIVE") throw new ShiftNotActiveError();
    if (input.actualCash < 0 || Number.isNaN(input.actualCash)) throw new InvalidCashAmountError();

    const expectedCash = roundMoney(
      this.props.openingCash + input.financials.cashSales - input.financials.cashExpensesTotal - input.financials.cashPurchasesTotal
    );
    const cashVariance = roundMoney(input.actualCash - expectedCash);
    const threshold = input.varianceAckThresholdEgp ?? VARIANCE_ACK_THRESHOLD_EGP;
    const varianceStatus: VarianceStatus = Math.abs(cashVariance) <= threshold ? "NONE" : "PENDING_REVIEW";

    this.props.status = varianceStatus === "NONE" ? "CLOSED" : "PENDING_REVIEW";
    this.props.closedAt = new Date();
    this.props.closedBy = input.closedBy;
    this.props.actualCash = input.actualCash;
    this.props.expectedCash = expectedCash;
    this.props.cashVariance = cashVariance;
    this.props.closingNotes = input.closingNotes ?? null;
    this.props.cashSales = input.financials.cashSales;
    this.props.cardSales = input.financials.cardSales;
    this.props.otherSales = input.financials.otherSales;
    this.props.orderCount = input.financials.orderCount;
    this.props.cashExpensesTotal = input.financials.cashExpensesTotal;
    this.props.cashPurchasesTotal = input.financials.cashPurchasesTotal;
    this.props.varianceStatus = varianceStatus;
  }

  reviewVariance(input: { decision: "approve" | "acknowledge"; notes?: string | null; reviewerId: string }): void {
    if (this.props.status !== "PENDING_REVIEW") throw new ShiftNotPendingReviewError();
    this.props.status = "CLOSED";
    this.props.varianceStatus = input.decision === "approve" ? "APPROVED" : "ACKNOWLEDGED";
    this.props.varianceReviewedBy = input.reviewerId;
    this.props.varianceReviewedAt = new Date();
    this.props.varianceReviewNotes = input.notes ?? null;
  }

  assertReconcilable(shortageAmount: number, shortageResolution: ShortageResolution | null): void {
    if (this.props.status !== "CLOSED") throw new ShiftNotClosedError();
    if (this.props.reconciliationStatus === "RECONCILED") throw new ShiftAlreadyReconciledError();
    if (!Number.isFinite(shortageAmount) || shortageAmount < 0) throw new InvalidShortageAmountError();
    if (shortageAmount > 0 && !shortageResolution) throw new ShortageResolutionRequiredError();
  }

  reconcile(input: {
    reconciledBy: string;
    notes?: string | null;
    shortageAmount: number;
    shortageResolution?: ShortageResolution | null;
    shortageAdjustmentId?: string | null;
    shortagePurchaseId?: string | null;
  }): void {
    const resolution = input.shortageAmount > 0 ? input.shortageResolution ?? null : null;
    this.assertReconcilable(input.shortageAmount, resolution);
    this.props.reconciliationStatus = "RECONCILED";
    this.props.reconciledBy = input.reconciledBy;
    this.props.reconciledAt = new Date();
    this.props.reconciliationNotes = input.notes ?? null;
    this.props.shortageAmount = roundMoney(input.shortageAmount);
    this.props.shortageResolution = resolution;
    this.props.shortageAdjustmentId = resolution === "CASHIER_ADVANCE" ? input.shortageAdjustmentId ?? null : null;
    this.props.shortagePurchaseId = resolution === "PURCHASE" ? input.shortagePurchaseId ?? null : null;
  }

  get branchId(): string { return this.props.branchId; }
  get userId(): string { return this.props.userId; }
  get status(): ShiftStatus { return this.props.status; }
  get openedAt(): Date { return this.props.openedAt; }
  get openingCash(): number { return this.props.openingCash; }
  get openingNotes(): string | null { return this.props.openingNotes; }
  get closedAt(): Date | null { return this.props.closedAt; }
  get closedBy(): string | null { return this.props.closedBy; }
  get actualCash(): number | null { return this.props.actualCash; }
  get expectedCash(): number | null { return this.props.expectedCash; }
  get cashVariance(): number | null { return this.props.cashVariance; }
  get closingNotes(): string | null { return this.props.closingNotes; }
  get cashSales(): number { return this.props.cashSales; }
  get cardSales(): number { return this.props.cardSales; }
  get otherSales(): number { return this.props.otherSales; }
  get orderCount(): number { return this.props.orderCount; }
  get cashExpensesTotal(): number { return this.props.cashExpensesTotal; }
  get cashPurchasesTotal(): number { return this.props.cashPurchasesTotal; }
  get varianceStatus(): VarianceStatus { return this.props.varianceStatus; }
  get varianceReviewedBy(): string | null { return this.props.varianceReviewedBy; }
  get varianceReviewedAt(): Date | null { return this.props.varianceReviewedAt; }
  get varianceReviewNotes(): string | null { return this.props.varianceReviewNotes; }
  get reconciliationStatus(): ReconciliationStatus { return this.props.reconciliationStatus; }
  get reconciledBy(): string | null { return this.props.reconciledBy; }
  get reconciledAt(): Date | null { return this.props.reconciledAt; }
  get reconciliationNotes(): string | null { return this.props.reconciliationNotes; }
  get shortageAmount(): number { return this.props.shortageAmount; }
  get shortageAdjustmentId(): string | null { return this.props.shortageAdjustmentId; }
  get shortageResolution(): ShortageResolution | null { return this.props.shortageResolution; }
  get shortagePurchaseId(): string | null { return this.props.shortagePurchaseId; }
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}
