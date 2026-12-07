import { Inject, Injectable } from "@nestjs/common";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { COMPANY_DIRECTORY, type CompanyDirectoryPort } from "../../../companies/domain/ports/company-directory.port";
import { applyPostingDefaults, loadPostingDefaults } from "../../../companies/infrastructure/seed/company-charts.seed";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { POSTING_ACCOUNT_RESOLVER, type PostingAccountResolverPort } from "../../domain/ports/posting-account-resolver.port";
import { POSTING_ROLES, type PostingRole } from "../../domain/posting-role";
import { CompanyMismatchError, InvalidPostingAccountError } from "../../domain/errors";

@Injectable()
export class PostingAccountsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tx: TransactionService,
    @Inject(POSTING_ACCOUNT_RESOLVER) private readonly resolver: PostingAccountResolverPort,
    @Inject(ACCOUNT_REPOSITORY) private readonly accounts: AccountRepositoryPort,
    @Inject(COMPANY_DIRECTORY) private readonly companies: CompanyDirectoryPort
  ) {}

  async overview(companyId: string) {
    const mappings = await this.resolver.listMappings(companyId);
    const roles = [];
    for (const def of POSTING_ROLES) {
      const own = mappings.filter((m) => m.role === def.role);
      const companyLevel = own.find((m) => m.branchId === null) ?? null;
      const resolved = await this.resolver.resolve(def.role, companyId, null);
      roles.push({
        role: def.role,
        label: def.label,
        legacyCode: def.legacyCode,
        perBranch: def.perBranch,
        account: companyLevel ? { id: companyLevel.accountId, code: companyLevel.accountCode, name: companyLevel.accountName } : null,
        branches: own
          .filter((m) => m.branchId !== null)
          .map((m) => ({ branchId: m.branchId, account: { id: m.accountId, code: m.accountCode, name: m.accountName } })),
        resolvedAccount: resolved ? { id: resolved.id, code: resolved.code, name: resolved.name } : null,
        usesLegacyFallback: !companyLevel && !!resolved && resolved.code === def.legacyCode,
      });
    }
    return { companyId, roles };
  }

  async set(input: { companyId: string; role: PostingRole; branchId: string | null; accountId: string; updatedBy: string | null }): Promise<void> {
    await this.tx.run(async () => {
      const account = await this.accounts.findById(input.accountId);
      if (!account || account.companyId !== input.companyId) throw new InvalidPostingAccountError("الحساب مش من دليل حسابات الشركة دي");
      if (!account.isPostable) throw new InvalidPostingAccountError("الحساب تجميعي ومينفعش يترحّل عليه");
      if (!account.isActive) throw new InvalidPostingAccountError("الحساب موقوف");
      if (input.branchId && (await this.companies.companyIdOfBranch(input.branchId)) !== input.companyId) throw new CompanyMismatchError();
      await this.resolver.setMapping(input);
    });
  }

  async clear(input: { companyId: string; role: PostingRole; branchId: string | null }): Promise<void> {
    await this.tx.run(async () => {
      await this.resolver.clearMapping(input);
    });
  }

  async applyDefaults(companyId: string, options: { includeManual: boolean; updatedBy: string | null }): Promise<void> {
    const company = await this.companies.findById(companyId);
    if (!company) throw new InvalidPostingAccountError("الشركة مش موجودة");
    const defaults = loadPostingDefaults()[company.code] ?? [];
    await this.tx.run(async () => {
      await applyPostingDefaults(this.db, companyId, defaults, options);
    });
  }
}
