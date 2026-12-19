import { Inject, Injectable } from "@nestjs/common";
import { and, asc, eq, isNull } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { COMPANY_DIRECTORY, type CompanyDirectoryPort } from "../../../companies/domain/ports/company-directory.port";
import type { Account } from "../../domain/account.aggregate";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import type {
  PostingAccountMapping,
  PostingAccountResolverPort,
  PostingContext,
} from "../../domain/ports/posting-account-resolver.port";
import type { PostingRole } from "../../domain/posting-role";
import { resolvePostingAccountId } from "./posting-account.queries";
import { accounts, companyPostingAccounts } from "./accounting.tables";

@Injectable()
export class PostingAccountResolver implements PostingAccountResolverPort {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ACCOUNT_REPOSITORY) private readonly accounts: AccountRepositoryPort,
    @Inject(COMPANY_DIRECTORY) private readonly companies: CompanyDirectoryPort
  ) {}

  async companyFor(context: PostingContext): Promise<string> {
    if (context.companyId) return context.companyId;
    if (context.branchId) {
      const companyId = await this.companies.companyIdOfBranch(context.branchId);
      if (companyId) return companyId;
    }
    return this.companies.defaultCompanyId();
  }

  async resolve(role: PostingRole, companyId: string, branchId: string | null): Promise<Account | null> {
    const accountId = await resolvePostingAccountId(this.db, role, companyId, branchId);
    return accountId ? this.accounts.findById(accountId) : null;
  }

  async listMappings(companyId: string): Promise<PostingAccountMapping[]> {
    const rows = await this.db
      .select({
        id: companyPostingAccounts.id,
        company_id: companyPostingAccounts.company_id,
        role: companyPostingAccounts.role,
        branch_id: companyPostingAccounts.branch_id,
        account_id: companyPostingAccounts.account_id,
        code: accounts.code,
        name: accounts.name,
      })
      .from(companyPostingAccounts)
      .innerJoin(accounts, eq(accounts.id, companyPostingAccounts.account_id))
      .where(eq(companyPostingAccounts.company_id, companyId))
      .orderBy(asc(companyPostingAccounts.role), asc(companyPostingAccounts.branch_id));
    return rows.map((r) => ({
      id: r.id,
      companyId: r.company_id,
      role: r.role as PostingRole,
      branchId: r.branch_id,
      accountId: r.account_id,
      accountCode: r.code,
      accountName: r.name,
    }));
  }

  async setMapping(input: { companyId: string; role: PostingRole; branchId: string | null; accountId: string; updatedBy: string | null }): Promise<void> {
    const updated = await this.db
      .update(companyPostingAccounts)
      .set({ account_id: input.accountId, updated_by: input.updatedBy, updated_at: new Date() })
      .where(this.mappingKey(input))
      .returning({ id: companyPostingAccounts.id });
    if (updated.length > 0) return;
    await this.db.insert(companyPostingAccounts).values({
      company_id: input.companyId,
      role: input.role,
      branch_id: input.branchId,
      account_id: input.accountId,
      updated_by: input.updatedBy,
    });
  }

  async clearMapping(input: { companyId: string; role: PostingRole; branchId: string | null }): Promise<boolean> {
    const removed = await this.db.delete(companyPostingAccounts).where(this.mappingKey(input)).returning({ id: companyPostingAccounts.id });
    return removed.length > 0;
  }

  private mappingKey(input: { companyId: string; role: PostingRole; branchId: string | null }) {
    return and(
      eq(companyPostingAccounts.company_id, input.companyId),
      eq(companyPostingAccounts.role, input.role),
      input.branchId ? eq(companyPostingAccounts.branch_id, input.branchId) : isNull(companyPostingAccounts.branch_id)
    );
  }
}
