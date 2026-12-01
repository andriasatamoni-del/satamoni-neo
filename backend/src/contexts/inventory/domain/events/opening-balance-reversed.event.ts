import { DomainEvent } from "../../../../shared/events/domain-event";

export class OpeningBalanceReversedEvent extends DomainEvent {
  readonly eventName = "OpeningBalanceReversed";

  constructor(
    public readonly openingBalanceId: string,
    public readonly branchId: string,
    public readonly reversedBy: string | null,
    public readonly reason: string
  ) {
    super();
  }
}
