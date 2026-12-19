import { DomainError, ConflictDomainError } from "../../../shared/domain/domain-error";

export { DomainError };

export class ShiftAlreadyActiveError extends ConflictDomainError {
  constructor() {
    super("عندك شيفت شغال بالفعل - لازم تقفله الأول");
  }
}

export class ShiftNotActiveError extends ConflictDomainError {
  constructor() {
    super("الشيفت ده مش شغال");
  }
}

export class ShiftNotPendingReviewError extends ConflictDomainError {
  constructor() {
    super("الشيفت ده مش في حالة انتظار مراجعة");
  }
}

export class ShiftNotFoundError extends DomainError {
  constructor() {
    super("الشيفت ده مش موجود");
  }
}

export class InvalidCashAmountError extends DomainError {
  constructor() {
    super("قيمة الكاش غير صالحة");
  }
}

export class BranchRequiredError extends DomainError {
  constructor() {
    super("لازم تحدد الفرع");
  }
}

export class InvalidCashDrawerEntryAmountError extends DomainError {
  constructor() {
    super("قيمة المصروف/المشترى لازم تكون أكبر من صفر");
  }
}

export class CashDrawerEntryLabelRequiredError extends DomainError {
  constructor() {
    super("لازم تكتب بيان للمصروف/المشترى");
  }
}

export class ShiftNotClosedError extends ConflictDomainError {
  constructor() {
    super("الشيفت لازم يكون مقفول ومراجَع قبل التقفيل المحاسبي");
  }
}

export class ShiftAlreadyReconciledError extends ConflictDomainError {
  constructor() {
    super("الشيفت ده اتقفل محاسبيًا بالفعل");
  }
}

export class InvalidShortageAmountError extends DomainError {
  constructor() {
    super("قيمة العجز غير صالحة");
  }
}

export class CashierHasNoEmployeeError extends DomainError {
  constructor() {
    super("الكاشير ده مش مربوط بموظف في الموارد البشرية - اربطه الأول عشان العجز يتسجل عليه");
  }
}

export class ShortageResolutionRequiredError extends DomainError {
  constructor() {
    super("لازم تحدد العجز هيتسجل سلفة على الكاشير ولا مشتريات");
  }
}

export class ShortagePurchaseDescriptionRequiredError extends DomainError {
  constructor() {
    super("لازم تكتب اتشرى إيه بالمبلغ الناقص");
  }
}

export class InvalidCashDrawerEntryLineError extends DomainError {
  constructor() {
    super("كل بند في الفاتورة لازم يكون ليه اسم وكمية أكبر من صفر وسعر مش بالسالب");
  }
}

export class CashDrawerPurchaseItemNotFoundError extends DomainError {
  constructor() {
    super("الصنف ده مش موجود في المخزون كمادة خام");
  }
}

export class CashDrawerEntryNotFoundError extends DomainError {
  constructor() {
    super("المصروف/المشترى ده مش موجود");
  }
}

export class CashDrawerEntryAlreadyApprovedError extends ConflictDomainError {
  constructor() {
    super("الفاتورة دي المحاسب اعتمدها خلاص، مينفعش تتعدّل أو تتمسح");
  }
}
