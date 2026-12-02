import { Inject, Injectable } from "@nestjs/common";
import type { PageRequest } from "../../../../shared/http/list-query.dto";
import {
  OPENING_BALANCE_REPOSITORY,
  type OpeningBalanceListFilter,
  type OpeningBalanceRepositoryPort,
  type OpeningBalanceSummary,
} from "../../domain/ports/opening-balance-repository.port";

@Injectable()
export class ListOpeningBalancesHandler {
  constructor(@Inject(OPENING_BALANCE_REPOSITORY) private readonly documents: OpeningBalanceRepositoryPort) {}

  execute(filter: OpeningBalanceListFilter, page?: PageRequest): Promise<{ rows: OpeningBalanceSummary[]; total: number }> {
    return this.documents.list(filter, page);
  }
}
