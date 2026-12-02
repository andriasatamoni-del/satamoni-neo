import { Inject, Injectable } from "@nestjs/common";
import { auditDetail } from "../../../../shared/audit/audit-context";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { OPENING_BALANCE_REPOSITORY, type OpeningBalanceRepositoryPort } from "../../domain/ports/opening-balance-repository.port";
import { OpeningBalanceNotFoundError } from "../../domain/errors";

@Injectable()
export class DeleteOpeningBalanceDraftHandler {
  constructor(
    @Inject(OPENING_BALANCE_REPOSITORY) private readonly documents: OpeningBalanceRepositoryPort,
    private readonly tx: TransactionService
  ) {}

  async execute(openingBalanceId: string): Promise<void> {
    await this.tx.run(async () => {
      if (!(await this.tx.lockRow("opening_balances", openingBalanceId))) throw new OpeningBalanceNotFoundError();
      const document = await this.documents.findById(openingBalanceId);
      if (!document) throw new OpeningBalanceNotFoundError();
      document.assertDraft();
      await this.documents.delete(document.id);
      auditDetail({ entityType: "opening_balances", entityId: document.id, branchId: document.branchId, before: { status: document.status, totalValue: document.totalValue } });
    });
  }
}
