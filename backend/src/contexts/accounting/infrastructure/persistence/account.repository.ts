import { Inject, Injectable } from "@nestjs/common";
import { and, asc, count, desc, eq } from "drizzle-orm";
import { paginate, totalOf } from "../../../../shared/database/pagination";
import type { PageRequest } from "../../../../shared/http/list-query.dto";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { Account, type AccountType, type NormalBalance } from "../../domain/account.aggregate";
import type { AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { accounts } from "./accounting.tables";

@Injectable()
export class AccountRepository implements AccountRepositoryPort {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async save(account: Account): Promise<void> {
    const row = this.toRow(account);
    await this.db
      .insert(accounts)
      .values(row)
      .onConflictDoUpdate({
        target: accounts.id,
        set: {
          name: row.name,
          account_type: row.account_type,
          parent_account_id: row.parent_account_id,
          branch_id: row.branch_id,
          is_active: row.is_active,
          is_system_account: row.is_system_account,
          name_en: row.name_en,
          description: row.description,
          increases_when: row.increases_when,
          decreases_when: row.decreases_when,
          example: row.example,
        },
      });
  }

  async findById(id: string): Promise<Account | null> {
    const [row] = await this.db.select().from(accounts).where(eq(accounts.id, id)).limit(1);
    return row ? this.toDomain(row) : null;
  }

  async findByCode(companyId: string, code: string): Promise<Account | null> {
    const [row] = await this.db.select().from(accounts).where(and(eq(accounts.company_id, companyId), eq(accounts.code, code.trim()))).limit(1);
    return row ? this.toDomain(row) : null;
  }

  async existsByCode(companyId: string, code: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.company_id, companyId), eq(accounts.code, code.trim())))
      .limit(1);
    return !!row;
  }

  async findByLegacyAccountId(legacyId: number): Promise<Account | null> {
    const [row] = await this.db.select().from(accounts).where(eq(accounts.legacy_account_id, legacyId)).limit(1);
    return row ? this.toDomain(row) : null;
  }

  async list(): Promise<Account[]> {
    return (await this.listPage()).rows;
  }

  async listPage(page?: PageRequest, companyId?: string | null): Promise<{ rows: Account[]; total: number }> {
    const where = companyId ? eq(accounts.company_id, companyId) : undefined;
    const query = this.db.select().from(accounts).where(where).orderBy(asc(accounts.code), desc(accounts.id)).$dynamic();
    const { rows, total } = await paginate(query, page, async () => totalOf(await this.db.select({ total: count() }).from(accounts).where(where)));
    return { rows: rows.map((r) => this.toDomain(r)), total };
  }

  private toRow(account: Account) {
    return {
      id: account.id,
      code: account.code,
      name: account.name,
      account_type: account.accountType,
      parent_account_id: account.parentAccountId,
      branch_id: account.branchId,
      is_active: account.isActive,
      is_system_account: account.isSystemAccount,
      legacy_account_id: account.legacyAccountId,
      created_at: account.createdAt,
      name_en: account.nameEn,
      normal_balance: account.normalBalance,
      is_postable: account.isPostable,
      description: account.description,
      increases_when: account.increasesWhen,
      decreases_when: account.decreasesWhen,
      example: account.example,
      ...(account.companyId ? { company_id: account.companyId } : {}),
    };
  }

  private toDomain(row: typeof accounts.$inferSelect): Account {
    return Account.reconstitute(row.id, {
      code: row.code,
      name: row.name,
      accountType: row.account_type as AccountType,
      parentAccountId: row.parent_account_id,
      branchId: row.branch_id,
      isActive: row.is_active,
      isSystemAccount: row.is_system_account,
      legacyAccountId: row.legacy_account_id,
      createdAt: row.created_at,
      companyId: row.company_id,
      nameEn: row.name_en,
      normalBalance: row.normal_balance as NormalBalance | null,
      isPostable: row.is_postable,
      description: row.description,
      increasesWhen: row.increases_when,
      decreasesWhen: row.decreases_when,
      example: row.example,
    });
  }
}
