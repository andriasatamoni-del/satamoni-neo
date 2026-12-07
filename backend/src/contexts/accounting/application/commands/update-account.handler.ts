import { Inject, Injectable } from "@nestjs/common";
import type { Account, AccountGuide } from "../../domain/account.aggregate";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { AccountNotFoundError } from "../../domain/errors";

export interface UpdateAccountCommand extends AccountGuide {
  accountId: string;
  name?: string;
  nameEn?: string | null;
  isActive?: boolean;
}

@Injectable()
export class UpdateAccountHandler {
  constructor(@Inject(ACCOUNT_REPOSITORY) private readonly accounts: AccountRepositoryPort) {}

  async load(accountId: string): Promise<Account> {
    const account = await this.accounts.findById(accountId);
    if (!account) throw new AccountNotFoundError();
    return account;
  }

  async execute(command: UpdateAccountCommand, account?: Account): Promise<Account> {
    const target = account ?? (await this.load(command.accountId));
    const { accountId: _ignored, ...changes } = command;
    target.editProfile(changes);
    await this.accounts.save(target);
    return target;
  }
}
