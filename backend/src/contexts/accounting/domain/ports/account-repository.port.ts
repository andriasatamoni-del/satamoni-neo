import type { PageRequest } from "../../../../shared/http/list-query.dto";
import type { Account } from "../account.aggregate";

export interface AccountRepositoryPort {
  save(account: Account): Promise<void>;
  findById(id: string): Promise<Account | null>;
  findByCode(companyId: string, code: string): Promise<Account | null>;
  existsByCode(companyId: string, code: string): Promise<boolean>;
  findByLegacyAccountId(legacyId: number): Promise<Account | null>;
  list(): Promise<Account[]>;
  listPage(page?: PageRequest, companyId?: string | null): Promise<{ rows: Account[]; total: number }>;
}

export const ACCOUNT_REPOSITORY = Symbol("ACCOUNT_REPOSITORY");
