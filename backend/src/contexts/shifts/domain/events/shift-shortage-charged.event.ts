import { DomainEvent } from "../../../../shared/events/domain-event";

// عجز شيفت اتحمّل على الكاشير كسلفة وقت التقفيل المحاسبي - مستهلك: Accounting (نقل العجز من مصروف فروق الكاش
// لحساب سلف العاملين، لأن الكاشير هو اللي هيدفعه من مرتبه مش الشركة)
export class ShiftShortageChargedEvent extends DomainEvent {
  readonly eventName = "ShiftShortageCharged";

  constructor(
    public readonly shiftId: string,
    public readonly branchId: string,
    public readonly adjustmentId: string,
    public readonly amount: number,
    public readonly chargedBy: string
  ) {
    super();
  }
}
