import { randomUUID } from "node:crypto";
import { CashDrawerEntryLabelRequiredError, InvalidCashDrawerEntryAmountError, InvalidCashDrawerEntryLineError } from "./errors";

export const CASH_DRAWER_ENTRY_TYPES = ["EXPENSE", "PURCHASE"] as const;
export type CashDrawerEntryType = (typeof CASH_DRAWER_ENTRY_TYPES)[number];

// بند في فاتورة المصروف/المشترى: اسم، كمية، سعر الوحدة. لو مربوط بصنف مخزون (مادة خام) المشترى بيزوّد رصيده
export interface CashDrawerEntryLine {
  description: string;
  inventoryItemId: string | null;
  unit: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface CashDrawerEntryProps {
  shiftId: string;
  branchId: string;
  userId: string;
  entryType: CashDrawerEntryType;
  amount: number;
  label: string;
  notes: string | null;
  lines: CashDrawerEntryLine[];
  vendorName: string | null;
  invoiceNumber: string | null;
  createdBy: string;
  createdAt: Date;
}

// CashDrawerEntry - مصروف أو مشترى نقدي اتسجل من درج الكاشير أثناء شيفته (نفس مفهوم expenses/purchases
// في الريبو القديم، لكن هنا كبند واحد مبسّط بدل جدولين منفصلين - راجع تعليق Treasury.aggregate: درج
// الكاشير أثناء شيفته اتمثّل عمدًا كـCashierShift مش كخزينة تالتة، فالبند ده جزء من نفس الـcontext).
// الفلوس بتتسجل كـ"خرجت من الدرج" وقت التسجيل نفسه فورًا - مفيش حالة "معلّق"/مراجعة قبل ما تدخل حساب
// الكاش المتوقع (نفس فلسفة الريبو القديم بالظبط: راجع تعليق computeShiftFinancials هناك)
export class CashDrawerEntry {
  private constructor(
    public readonly id: string,
    private props: CashDrawerEntryProps
  ) {}

  static register(input: {
    shiftId: string;
    branchId: string;
    userId: string;
    entryType: string;
    amount?: number;
    label?: string;
    notes?: string | null;
    lines?: { description: string; inventoryItemId?: string | null; unit?: string | null; quantity: number; unitPrice: number }[];
    vendorName?: string | null;
    invoiceNumber?: string | null;
    createdBy: string;
  }): CashDrawerEntry {
    if (!CASH_DRAWER_ENTRY_TYPES.includes(input.entryType as CashDrawerEntryType)) {
      throw new InvalidCashDrawerEntryAmountError();
    }
    const lines: CashDrawerEntryLine[] = (input.lines ?? []).map((line) => {
      const quantity = Number(line.quantity);
      const unitPrice = Number(line.unitPrice);
      if (!line.description?.trim() || !(quantity > 0) || !(unitPrice >= 0)) throw new InvalidCashDrawerEntryLineError();
      return {
        description: line.description.trim(),
        inventoryItemId: line.inventoryItemId ?? null,
        unit: line.unit?.trim() || null,
        quantity,
        unitPrice,
        lineTotal: round2(quantity * unitPrice),
      };
    });
    // الفاتورة ببنود: المبلغ = مجموع البنود، والبيان لو فاضي = أسماء البنود
    const amount = lines.length > 0 ? round2(lines.reduce((sum, line) => sum + line.lineTotal, 0)) : Number(input.amount);
    const label = input.label?.trim() || lines.map((line) => line.description).join("، ");
    if (!(amount > 0)) throw new InvalidCashDrawerEntryAmountError();
    if (!label) throw new CashDrawerEntryLabelRequiredError();

    return new CashDrawerEntry(randomUUID(), {
      shiftId: input.shiftId,
      branchId: input.branchId,
      userId: input.userId,
      entryType: input.entryType as CashDrawerEntryType,
      amount,
      label,
      notes: input.notes?.trim() || null,
      lines,
      vendorName: input.vendorName?.trim() || null,
      invoiceNumber: input.invoiceNumber?.trim() || null,
      createdBy: input.createdBy,
      createdAt: new Date(),
    });
  }

  static reconstitute(id: string, props: CashDrawerEntryProps): CashDrawerEntry {
    return new CashDrawerEntry(id, props);
  }

  get shiftId(): string { return this.props.shiftId; }
  get branchId(): string { return this.props.branchId; }
  get userId(): string { return this.props.userId; }
  get entryType(): CashDrawerEntryType { return this.props.entryType; }
  get amount(): number { return this.props.amount; }
  get label(): string { return this.props.label; }
  get notes(): string | null { return this.props.notes; }
  get lines(): CashDrawerEntryLine[] { return this.props.lines; }
  get vendorName(): string | null { return this.props.vendorName; }
  get invoiceNumber(): string | null { return this.props.invoiceNumber; }
  get createdBy(): string { return this.props.createdBy; }
  get createdAt(): Date { return this.props.createdAt; }
}
