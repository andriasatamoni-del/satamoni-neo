import { Inject, Injectable } from "@nestjs/common";
import { ACCOUNTING_REPORTS_READER, type AccountingReportsReaderPort } from "../../domain/ports/accounting-reports-reader.port";
import { buildBalanceSheet, type BalanceSheet } from "../../domain/accounting-reports";

@Injectable()
export class GetBalanceSheetHandler {
  constructor(@Inject(ACCOUNTING_REPORTS_READER) private readonly reports: AccountingReportsReaderPort) {}

  async execute(asOf: Date, companyId: string): Promise<BalanceSheet> {
    const trial = await this.reports.trialBalance(asOf, null, companyId);
    return buildBalanceSheet(trial.rows, trial.asOf, companyId);
  }
}
