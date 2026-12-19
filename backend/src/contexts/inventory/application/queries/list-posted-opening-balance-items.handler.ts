import { Inject, Injectable } from "@nestjs/common";
import {
  OPENING_BALANCE_REPOSITORY,
  type EffectiveOpeningBalanceItem,
  type OpeningBalanceRepositoryPort,
} from "../../domain/ports/opening-balance-repository.port";

@Injectable()
export class ListPostedOpeningBalanceItemsHandler {
  constructor(@Inject(OPENING_BALANCE_REPOSITORY) private readonly documents: OpeningBalanceRepositoryPort) {}

  execute(branchId: string): Promise<EffectiveOpeningBalanceItem[]> {
    return this.documents.listEffectiveItems(branchId);
  }
}
