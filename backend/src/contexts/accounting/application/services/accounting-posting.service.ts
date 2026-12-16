import { Inject, Injectable, Logger } from "@nestjs/common";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { JOURNAL_ENTRY_REPOSITORY, type JournalEntryRepositoryPort } from "../../domain/ports/journal-entry-repository.port";
import {
  POSTING_ACCOUNT_RESOLVER,
  type PostingAccountResolverPort,
  type PostingContext,
} from "../../domain/ports/posting-account-resolver.port";
import { POSTING_ROLE, postingRoleDefinition, type PostingRole } from "../../domain/posting-role";
import type { Account } from "../../domain/account.aggregate";
import type { JournalEntry } from "../../domain/journal-entry.aggregate";
import { AccountingNotConfiguredError } from "../../domain/errors";

export type AccountingEnforcement = "strict" | "deferred";

export function accountingEnforcement(): AccountingEnforcement {
  return process.env.ACCOUNTING_ENFORCEMENT === "deferred" ? "deferred" : "strict";
}

export type ReversalOutcome = "reversed" | "already_reversed" | "nothing_to_reverse";

export type PostingAccounts<R extends PostingRole> = Record<R, Account> & { companyId: string };

export function missingRoleName(role: PostingRole): string {
  return postingRoleDefinition(role).legacyCode ?? role;
}

@Injectable()
export class AccountingPostingService {
  private readonly logger = new Logger(AccountingPostingService.name);

  constructor(
    @Inject(JOURNAL_ENTRY_REPOSITORY) private readonly entries: JournalEntryRepositoryPort,
    @Inject(ACCOUNT_REPOSITORY) private readonly accounts: AccountRepositoryPort,
    @Inject(POSTING_ACCOUNT_RESOLVER) private readonly resolver: PostingAccountResolverPort
  ) {}

  companyFor(context: PostingContext): Promise<string> {
    return this.resolver.companyFor(context);
  }

  // الحساب الأب اللي تتحط تحته حسابات الخزن والبنوك: أب حساب النقدية المربوط للشركة، وإلا "1.1.1" في الدليل الافتراضي
  async cashParentAccountId(companyId: string): Promise<string | null> {
    const cash = await this.resolver.resolve(POSTING_ROLE.CASH, companyId, null);
    if (cash?.parentAccountId) return cash.parentAccountId;
    return (await this.accounts.findByCode(companyId, "1.1.1"))?.id ?? null;
  }

  // خزينة الفرع الرئيسية هي نقدية الفرع: مبيعات الكاش ومصروفات الفرع وسدادات الموردين كلها تتقيّد على حسابها.
  // ما بنغيّرش ربط موجود للفرع ده لو المحاسب حدده بنفسه.
  async linkBranchCashAccount(companyId: string, branchId: string, accountId: string): Promise<boolean> {
    const mappings = await this.resolver.listMappings(companyId);
    if (mappings.some((m) => m.role === POSTING_ROLE.CASH && m.branchId === branchId)) return false;
    await this.resolver.setMapping({ companyId, role: POSTING_ROLE.CASH, branchId, accountId, updatedBy: null });
    return true;
  }

  async resolveAccount(role: PostingRole, context: PostingContext): Promise<Account | null> {
    const companyId = await this.resolver.companyFor(context);
    return this.resolver.resolve(role, companyId, context.branchId ?? null);
  }

  async requireAccounts<R extends PostingRole>(
    roles: R[],
    context: PostingContext,
    flow: string,
    reference: string
  ): Promise<PostingAccounts<R> | null> {
    const companyId = await this.resolver.companyFor(context);
    const found = { companyId } as PostingAccounts<R>;
    const missing: string[] = [];
    for (const role of roles) {
      const account = await this.resolver.resolve(role, companyId, context.branchId ?? null);
      if (account) (found as Record<R, Account>)[role] = account;
      else missing.push(missingRoleName(role));
    }
    return this.outcome(found, missing, flow, reference);
  }

  async requireAccountCodes(
    codes: string[],
    context: PostingContext,
    flow: string,
    reference: string
  ): Promise<(Record<string, Account> & { companyId: string }) | null> {
    const companyId = await this.resolver.companyFor(context);
    const found = { companyId } as Record<string, Account> & { companyId: string };
    const missing: string[] = [];
    for (const code of codes) {
      const account = await this.accounts.findByCode(companyId, code);
      if (account) found[code] = account;
      else missing.push(code);
    }
    return this.outcome(found, missing, flow, reference);
  }

  private outcome<T>(found: T, missing: string[], flow: string, reference: string): T | null {
    if (missing.length === 0) return found;
    if (accountingEnforcement() === "strict") throw new AccountingNotConfiguredError(missing, flow);
    this.logger.warn(`DEFERRED posting for ${flow} ${reference}: chart of accounts lacks ${missing.join("/")} - will appear in the journal coverage report`);
    return null;
  }

  async postOnce(entry: JournalEntry): Promise<boolean> {
    if (entry.sourceId) {
      const existing = await this.entries.findBySource(entry.sourceType, entry.sourceId);
      if (existing.length > 0) return false;
    }
    await this.entries.save(entry);
    return true;
  }

  async reverseBySource(
    sourceType: string,
    sourceId: string,
    by: string | null,
    reason: string
  ): Promise<ReversalOutcome> {
    const found = await this.entries.findBySource(sourceType, sourceId);
    const posted = found.find((e) => e.status === "POSTED");
    if (!posted) return found.some((e) => e.status === "REVERSED") ? "already_reversed" : "nothing_to_reverse";
    const reversal = posted.reverse({ reversedBy: by, reason });
    await this.entries.markReversed(posted.id, posted.reversedAt!);
    await this.entries.save(reversal);
    return "reversed";
  }
}
