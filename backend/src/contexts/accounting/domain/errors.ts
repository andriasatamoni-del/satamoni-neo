import { DomainError, ConflictDomainError } from "../../../shared/domain/domain-error";

export { DomainError };

export class AccountCodeRequiredError extends DomainError {
  constructor() {
    super("كود الحساب مطلوب");
  }
}

export class UnknownAccountTypeError extends DomainError {
  constructor(value: string) {
    super(`نوع الحساب ده مش معروف: ${value}`);
  }
}

export class AccountNotFoundError extends DomainError {
  constructor() {
    super("الحساب ده مش موجود");
  }
}

export class DuplicateAccountCodeError extends DomainError {
  constructor(code: string) {
    super(`في حساب بنفس الكود ده بالفعل: ${code}`);
  }
}

export class EmptyJournalEntryError extends DomainError {
  constructor() {
    super("لازم القيد يكون فيه سطرين على الأقل");
  }
}

export class UnbalancedJournalEntryError extends DomainError {
  constructor(totalDebit: number, totalCredit: number) {
    super(`القيد غير متزن: مدين ${totalDebit} ≠ دائن ${totalCredit}`);
  }
}

export class InvalidJournalEntryLineError extends DomainError {
  constructor() {
    super("كل سطر لازم يكون مدين أو دائن (مش الاتنين، ومش صفر في الاتنين)");
  }
}

export class JournalEntryNotFoundError extends DomainError {
  constructor() {
    super("القيد ده مش موجود");
  }
}

export class JournalEntryNotPostedError extends ConflictDomainError {
  constructor() {
    super("القيد ده لسه مش POSTED، مينفعش يتعكس");
  }
}

export class JournalEntryAlreadyReversedError extends ConflictDomainError {
  constructor() {
    super("القيد ده اتعكس بالفعل");
  }
}

export class JournalEntryNotDraftError extends ConflictDomainError {
  constructor() {
    super("القيد ده لازم يكون DRAFT عشان تقدر ترحّله");
  }
}

export class AccountingPeriodClosedError extends DomainError {
  constructor(year: number, month: number) {
    super(`الشهر المحاسبي ${year}-${String(month).padStart(2, "0")} مقفول - مينفعش يترحّل عليه أي قيد جديد`);
  }
}

export class AccountingPeriodAlreadyClosedError extends ConflictDomainError {
  constructor(year: number, month: number) {
    super(`الشهر المحاسبي ${year}-${String(month).padStart(2, "0")} مقفول بالفعل`);
  }
}

export class FiscalYearAlreadyClosedError extends ConflictDomainError {
  constructor(year: number) {
    super(`سنة ${year} مقفولة بالفعل`);
  }
}

export class FiscalYearMonthsNotAllClosedError extends DomainError {
  constructor(year: number, missingMonths: number[]) {
    super(`لازم كل شهور سنة ${year} تكون مقفولة الأول - الشهور [${missingMonths.join(", ")}] لسه مفتوحة`);
  }
}

export class NoActivityToCloseError extends DomainError {
  constructor(year: number) {
    super(`مفيش حركة محاسبية مسجّلة على سنة ${year} أصلًا - مفيش حاجة تتقفل`);
  }
}

export class RetainedEarningsAccountNotFoundError extends DomainError {
  constructor(code: string) {
    super(`حساب الأرباح المرحّلة (${code}) مش موجود في دليل الحسابات - محتاج يتسجّل الأول قبل إقفال أي سنة`);
  }
}

export class AccountingNotConfiguredError extends DomainError {
  readonly httpStatus = 503;
  constructor(public readonly missingCodes: string[], public readonly flow: string) {
    super(`دليل الحسابات غير مكتمل - الحسابات الناقصة (${missingCodes.join(", ")}) مطلوبة لعملية (${flow}). لازم المحاسب يضيفها قبل ما العملية دي تتسجّل`);
  }
}

export class InvalidPostingAccountError extends DomainError {
  constructor(reason: string) {
    super(`حساب الترحيل مش مناسب: ${reason}`);
  }
}

export class CompanyMismatchError extends DomainError {
  constructor() {
    super("الفرع ده تابع لشركة تانية غير الشركة المختارة");
  }
}

export class AccountNameRequiredError extends DomainError {
  constructor() {
    super("اسم الحساب مطلوب");
  }
}

export class InvalidParentAccountError extends DomainError {
  constructor(reason: string) {
    super(reason);
  }
}

export class FiscalYearNotClosedError extends ConflictDomainError {
  constructor(year: number) {
    super(`سنة ${year} مش مقفولة`);
  }
}

export class FiscalYearReopenBlockedError extends ConflictDomainError {
  constructor(year: number, laterYear: number) {
    super(`مينفعش تفتح سنة ${year} وسنة ${laterYear} بعدها مقفولة - افتح ${laterYear} الأول`);
  }
}

// قيود ليها سجل مرتبط بيها (إقفال سنة، إهلاك، شراء/استبعاد أصل) - عكسها من زرار العكس العادي هيسيب السجل غلط
const PROTECTED_SOURCE_HINT: Record<string, string> = {
  vat_sale: "قيد الضريبة مايتعكسش من هنا - ألغي المستند من شاشة ضريبة القيمة المضافة",
  vat_purchase: "قيد الضريبة مايتعكسش من هنا - ألغي المستند من شاشة ضريبة القيمة المضافة",
  vat_payment: "قيد سداد الضريبة مايتعكسش من هنا - ألغيه من شاشة ضريبة القيمة المضافة",
  recurring_entry: "القيد المتكرر مايتعكسش من هنا - ألغيه من شاشة القيود المتكررة",
  custody_issue: "قيد العهدة مايتعكسش من هنا - ألغي الحركة من شاشة العُهد",
  custody_settle: "قيد العهدة مايتعكسش من هنا - ألغي الحركة من شاشة العُهد",
  custody_return: "قيد العهدة مايتعكسش من هنا - ألغي الحركة من شاشة العُهد",
  bank_statement: "القيد ده اتعمل من كشف البنك - امسحه من شاشة تسوية البنك",
  prepaid_payment: "قيد دفع المصروف المقدم مايتعكسش من هنا - امسح الجدول من شاشة المصروفات المقدمة والمستحقة",
  amortization: "قيد توزيع المصروف مايتعكسش من هنا - ألغيه من شاشة المصروفات المقدمة والمستحقة",
  accrual_settlement: "قيد سداد المصروف المستحق مايتعكسش من هنا - ألغيه من شاشة المصروفات المقدمة والمستحقة",
  withholding_supplier: "قيد ضريبة الخصم مايتعكسش من هنا - ألغي المستند من شاشة ضرائب الخصم والتحصيل",
  withholding_customer: "قيد ضريبة الخصم مايتعكسش من هنا - ألغي المستند من شاشة ضرائب الخصم والتحصيل",
  withholding_payment: "قيد توريد ضريبة الخصم مايتعكسش من هنا - ألغيه من شاشة ضرائب الخصم والتحصيل",
  credit_invoice: "قيد فاتورة الآجل مايتعكسش من هنا - ألغي الفاتورة من شاشة عملاء الآجل",
  credit_receipt: "قيد تحصيل الآجل مايتعكسش من هنا - ألغي التحصيل من شاشة عملاء الآجل",
  credit_note: "قيد الإشعار الدائن مايتعكسش من هنا - ألغيه من شاشة عملاء الآجل",
  year_end_closing: "قيد إقفال السنة مايتعكسش من هنا - استخدم «إعادة فتح السنة» من شاشة إقفال السنة",
  depreciation: "قيد الإهلاك مايتعكسش من هنا - استخدم «إلغاء إهلاك الشهر» من شاشة الأصول الثابتة",
  fixed_asset_acquisition: "قيد شراء الأصل مايتعكسش من هنا - امسح الأصل من شاشة الأصول الثابتة",
  fixed_asset_disposal: "قيد استبعاد الأصل مايتعكسش من هنا",
};

export function isProtectedSourceType(sourceType: string): boolean {
  return sourceType in PROTECTED_SOURCE_HINT;
}

export class ProtectedEntryReverseError extends ConflictDomainError {
  constructor(sourceType: string) {
    super(PROTECTED_SOURCE_HINT[sourceType] ?? "القيد ده مايتعكسش من هنا");
  }
}

export class FixedAssetNotFoundError extends DomainError {
  constructor() {
    super("الأصل مش موجود");
  }
}

export class FixedAssetError extends DomainError {
  constructor(reason: string) {
    super(reason);
  }
}

export class FixedAssetConflictError extends ConflictDomainError {
  constructor(reason: string) {
    super(reason);
  }
}

/** خطأ إدخال عام في شاشات المحاسبة (الموازنة، الضريبة) */
export class AccountingInputError extends DomainError {
  constructor(reason: string) {
    super(reason);
  }
}

export class AccountingConflictError extends ConflictDomainError {
  constructor(reason: string) {
    super(reason);
  }
}
