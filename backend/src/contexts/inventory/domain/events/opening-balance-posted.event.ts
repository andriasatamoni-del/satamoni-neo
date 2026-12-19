import { DomainEvent } from "../../../../shared/events/domain-event";

export class OpeningBalancePostedEvent extends DomainEvent {
  readonly eventName = "OpeningBalancePosted";

  constructor(
    public readonly openingBalanceId: string,
    public readonly branchId: string,
    public readonly balanceDate: Date,
    public readonly totalValue: number,
    public readonly postedBy: string | null
  ) {
    super();
  }
}
