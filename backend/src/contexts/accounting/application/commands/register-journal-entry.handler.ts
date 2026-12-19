import { Inject, Injectable } from "@nestjs/common";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import {
  JOURNAL_ENTRY_REPOSITORY,
  type JournalEntryRepositoryPort,
} from "../../domain/ports/journal-entry-repository.port";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { AccountNotFoundError, AccountingInputError } from "../../domain/errors";
import { CostCenterService } from "../services/cost-center.service";
import { AccountingPostingService } from "../services/accounting-posting.service";

export interface RegisterJournalEntryCommand {
  entryDate?: Date;
  description?: string | null;
  sourceType: string;
  sourceId?: string | null;
  branchId?: string | null;
  companyId?: string | null;
  lines: {
    accountId: string;
    debit: number;
    credit: number;
    description?: string | null;
    referenceType?: string | null;
    referenceId?: string | null;
    costCenterId?: string | null;
  }[];
  createdBy?: string | null;
}

@Injectable()
export class RegisterJournalEntryHandler {
  constructor(
    @Inject(JOURNAL_ENTRY_REPOSITORY) private readonly entries: JournalEntryRepositoryPort,
    @Inject(ACCOUNT_REPOSITORY) private readonly accounts: AccountRepositoryPort,
    private readonly posting: AccountingPostingService,
    private readonly costCenters: CostCenterService
  ) {}

  async execute(command: RegisterJournalEntryCommand): Promise<JournalEntry> {
    const companyId = await this.posting.companyFor({ companyId: command.companyId, branchId: command.branchId });
    for (const line of command.lines) {
      const account = await this.accounts.findById(line.accountId);
      if (!account || account.companyId !== companyId) throw new AccountNotFoundError();
    }
    const ccIds = [...new Set(command.lines.map((l) => l.costCenterId).filter((x): x is string => !!x))];
    for (const id of ccIds) {
      if (!(await this.costCenters.isUsable(companyId, id))) throw new AccountingInputError("مركز التكلفة مش موجود أو موقوف");
    }

    const entry = JournalEntry.register({ ...command, companyId });
    await this.entries.save(entry);
    return entry;
  }
}
