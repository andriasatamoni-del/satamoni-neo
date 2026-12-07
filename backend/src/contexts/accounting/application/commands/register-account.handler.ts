import { Inject, Injectable } from "@nestjs/common";
import { Account, type AccountGuide, type NormalBalance } from "../../domain/account.aggregate";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { DuplicateAccountCodeError, InvalidParentAccountError } from "../../domain/errors";

export interface RegisterAccountCommand extends AccountGuide {
  code: string;
  name: string;
  accountType: string;
  parentAccountId?: string | null;
  branchId?: string | null;
  isSystemAccount?: boolean;
  companyId: string;
  nameEn?: string | null;
  isPostable?: boolean;
  normalBalance?: NormalBalance | null;
}

@Injectable()
export class RegisterAccountHandler {
  constructor(@Inject(ACCOUNT_REPOSITORY) private readonly accounts: AccountRepositoryPort) {}

  async execute(command: RegisterAccountCommand): Promise<Account> {
    if (await this.accounts.existsByCode(command.companyId, command.code)) throw new DuplicateAccountCodeError(command.code);

    let accountType = command.accountType;
    let normalBalance = command.normalBalance ?? null;
    if (command.parentAccountId) {
      // A child lives under a heading (تجميعي) of the same company and inherits its type and nature.
      const parent = await this.accounts.findById(command.parentAccountId);
      if (!parent || parent.companyId !== command.companyId) throw new InvalidParentAccountError("الحساب الأب مش موجود في دليل الشركة دي");
      if (parent.isPostable) throw new InvalidParentAccountError(`الحساب ${parent.code} تفصيلي، ومينفعش يبقى تحته حسابات. اختار حساب تجميعي`);
      accountType = parent.accountType;
      normalBalance = normalBalance ?? parent.normalBalance;
    }

    const account = Account.register({ ...command, accountType, normalBalance });
    await this.accounts.save(account);
    return account;
  }
}
