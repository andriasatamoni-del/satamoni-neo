import { DomainEvent } from "../../../../shared/events/domain-event";

// بينشر لما تحضير الطلب يتقدّم خطوة (NEW->PREPARING->READY) - Printing بيشترك فيه عشان
// يطبع تذاكر المطبخ لحظة قبول طلب جاي من برّه (موقع/واتساب/كول سنتر) أي كان نوعه
export class KitchenStatusAdvancedEvent extends DomainEvent {
  readonly eventName = "KitchenStatusAdvanced";

  constructor(
    public readonly orderId: string,
    public readonly branchId: string,
    public readonly orderType: string,
    public readonly kitchenStatus: string
  ) {
    super();
  }
}
