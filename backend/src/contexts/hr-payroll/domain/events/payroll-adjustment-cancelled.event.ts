import { DomainEvent } from "../../../../shared/events/domain-event";

// سلفة/جزاء/مكافأة اتلغت - مستهلك: Accounting (عكس قيد سلفة عجز الشيفت لو كان اتعمل)
export class PayrollAdjustmentCancelledEvent extends DomainEvent {
  readonly eventName = "PayrollAdjustmentCancelled";

  constructor(
    public readonly adjustmentId: string,
    public readonly cancelledBy: string | null,
    public readonly reason: string | null
  ) {
    super();
  }
}
