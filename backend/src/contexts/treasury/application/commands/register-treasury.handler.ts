import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { Account } from "../../../accounting/domain/account.aggregate";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../../accounting/domain/ports/account-repository.port";
import { Treasury } from "../../domain/treasury.aggregate";
import { TREASURY_REPOSITORY, type TreasuryRepositoryPort } from "../../domain/ports/treasury-repository.port";
import { MainTreasuryAlreadyExistsError } from "../../domain/errors";
import { AccountingPostingService } from "../../../accounting/application/services/accounting-posting.service";

export interface RegisterTreasuryCommand {
  name: string;
  kind: string;
  branchId?: string | null;
  companyId?: string | null;
}

@Injectable()
export class RegisterTreasuryHandler {
  constructor(
    @Inject(TREASURY_REPOSITORY) private readonly treasuries: TreasuryRepositoryPort,
    @Inject(ACCOUNT_REPOSITORY) private readonly accounts: AccountRepositoryPort,
    private readonly posting: AccountingPostingService
  ) {}

  async execute(command: RegisterTreasuryCommand): Promise<Treasury> {
    if (command.kind === "MAIN" && command.branchId) {
      const existing = await this.treasuries.list({ branchId: command.branchId });
      if (existing.some((t) => t.kind === "MAIN")) throw new MainTreasuryAlreadyExistsError();
    }

    const companyId = command.branchId
      ? await this.posting.companyFor({ branchId: command.branchId })
      : await this.posting.companyFor({ companyId: command.companyId });
    const code = `${command.kind === "MAIN" ? "TRSY" : "BANK"}-${randomUUID().slice(0, 8).toUpperCase()}`;
    const parentAccountId = await this.posting.cashParentAccountId(companyId);
    const account = Account.register({ code, name: command.name, accountType: "ASSET", isSystemAccount: true, companyId, parentAccountId });
    await this.accounts.save(account);

    const treasury = Treasury.register({ name: command.name, kind: command.kind, branchId: command.branchId, accountId: account.id, companyId });
    await this.treasuries.save(treasury);
    if (treasury.kind === "MAIN" && command.branchId) {
      await this.posting.linkBranchCashAccount(companyId, command.branchId, account.id);
    }
    return treasury;
  }
}
