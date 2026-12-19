import type { Account } from "../account.aggregate";
import type { PostingRole } from "../posting-role";

export interface PostingContext {
  branchId?: string | null;
  companyId?: string | null;
}

export interface PostingAccountMapping {
  id: string;
  companyId: string;
  role: PostingRole;
  branchId: string | null;
  accountId: string;
  accountCode: string;
  accountName: string;
}

export interface PostingAccountResolverPort {
  companyFor(context: PostingContext): Promise<string>;
  resolve(role: PostingRole, companyId: string, branchId: string | null): Promise<Account | null>;
  listMappings(companyId: string): Promise<PostingAccountMapping[]>;
  setMapping(input: { companyId: string; role: PostingRole; branchId: string | null; accountId: string; updatedBy: string | null }): Promise<void>;
  clearMapping(input: { companyId: string; role: PostingRole; branchId: string | null }): Promise<boolean>;
}

export const POSTING_ACCOUNT_RESOLVER = Symbol("POSTING_ACCOUNT_RESOLVER");
