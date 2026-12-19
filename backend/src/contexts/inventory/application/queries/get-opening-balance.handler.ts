import { Inject, Injectable } from "@nestjs/common";
import { OPENING_BALANCE_REPOSITORY, type OpeningBalanceRepositoryPort } from "../../domain/ports/opening-balance-repository.port";
import type { OpeningBalance } from "../../domain/opening-balance.aggregate";
import { OpeningBalanceNotFoundError } from "../../domain/errors";

@Injectable()
export class GetOpeningBalanceHandler {
  constructor(@Inject(OPENING_BALANCE_REPOSITORY) private readonly documents: OpeningBalanceRepositoryPort) {}

  async execute(id: string): Promise<OpeningBalance> {
    const document = await this.documents.findById(id);
    if (!document) throw new OpeningBalanceNotFoundError();
    return document;
  }
}
