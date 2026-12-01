import { ConflictDomainError, DomainError } from "../../../shared/domain/domain-error";

export { DomainError };

export class BranchNameRequiredError extends DomainError {
  constructor() {
    super("اسم الفرع مطلوب");
  }
}

export class BranchNotFoundError extends DomainError {
  constructor() {
    super("الفرع ده مش موجود");
  }
}

export class DeliveryAreaNameRequiredError extends DomainError {
  constructor() {
    super("اسم المنطقة مطلوب");
  }
}

export class InvalidDeliveryFeeError extends DomainError {
  constructor() {
    super("رسوم التوصيل لازم تكون رقم صفر أو أكتر");
  }
}

export class DeliveryAreaNotFoundError extends DomainError {
  constructor() {
    super("المنطقة دي مش موجودة");
  }
}

export class DeliveryAreaNameTakenError extends ConflictDomainError {
  constructor(name: string) {
    super(`فيه منطقة اسمها "${name}" قبل كده`);
  }
}
