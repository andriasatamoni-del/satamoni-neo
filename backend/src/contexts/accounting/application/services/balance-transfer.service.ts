import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { and, eq, inArray, lte, notLike, sql } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { branches } from "../../../branches/infrastructure/persistence/branches.tables";
import { COMPANY_DIRECTORY, type CompanyDirectoryPort } from "../../../companies/domain/ports/company-directory.port";
import { applyPostingDefaults, loadPostingDefaults, type PostingDefault } from "../../../companies/infrastructure/seed/company-charts.seed";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { POSTING_ROLES } from "../../domain/posting-role";
import { InvalidPostingAccountError } from "../../domain/errors";
import { accounts, journalEntries, journalEntryLines } from "../../infrastructure/persistence/accounting.tables";
import { AccountingPostingService } from "./accounting-posting.service";

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface BalanceTransferRow {
  fromAccountId: string;
  fromCode: string;
  fromName: string;
  accountType: string;
  branchId: string | null;
  branchName: string | null;
  /** مدين - دائن (موجب = رصيد مدين) */
  netDebit: number;
  suggestedAccountId: string | null;
  suggestedCode: string | null;
  suggestedName: string | null;
}

export interface BalanceTransferMapping {
  fromAccountId: string;
  branchId: string | null;
  toAccountId: string;
}

// أداة نقل الأرصدة من الدليل القديم (أكواد مسطّحة زي 1100/4100) للشجرة الجديدة (أكواد بنقط زي 1.1.1.1.01):
// المعاينة بتحسب رصيد كل حساب قديم لكل فرع لحد التاريخ وبتقترح الحساب الجديد من posting-defaults؛ التنفيذ بيعيد
// حساب الأرصدة على السيرفر (مش بيثق في أرقام جاية من الشاشة)، وبيرحّل قيد نقل لكل فرع، ومعاه اختياريًا تحويل
// ربط الترحيل التلقائي للشجرة الجديدة وإيقاف الحسابات القديمة - الكل في transaction واحدة.
@Injectable()
export class BalanceTransferService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tx: TransactionService,
    private readonly posting: AccountingPostingService,
    @Inject(ACCOUNT_REPOSITORY) private readonly accountRepo: AccountRepositoryPort,
    @Inject(COMPANY_DIRECTORY) private readonly companies: CompanyDirectoryPort
  ) {}

  async preview(companyId: string, asOf: Date): Promise<{ companyId: string; asOf: string; rows: BalanceTransferRow[]; legacyAccounts: number }> {
    const legacy = await this.legacyAccounts(companyId);
    const balances = await this.balances(companyId, legacy.map((a) => a.id), asOf);
    const defaults = await this.defaultsFor(companyId);
    const chart = await this.db
      .select({ id: accounts.id, code: accounts.code, name: accounts.name, is_postable: accounts.is_postable, is_active: accounts.is_active })
      .from(accounts)
      .where(eq(accounts.company_id, companyId));
    const byCode = new Map(chart.filter((a) => a.is_postable && a.is_active).map((a) => [a.code, a]));
    const branchRows = await this.db.select({ id: branches.id, name: branches.name }).from(branches).where(eq(branches.company_id, companyId));
    const branchName = new Map(branchRows.map((b) => [b.id, b.name]));

    const rows: BalanceTransferRow[] = [];
    for (const b of balances) {
      const account = legacy.find((a) => a.id === b.accountId)!;
      const code = this.suggestCode(account.code, b.branchId ? branchName.get(b.branchId) ?? null : null, defaults);
      const target = code ? byCode.get(code) ?? null : null;
      rows.push({
        fromAccountId: account.id,
        fromCode: account.code,
        fromName: account.name,
        accountType: account.account_type,
        branchId: b.branchId,
        branchName: b.branchId ? branchName.get(b.branchId) ?? null : null,
        netDebit: b.net,
        suggestedAccountId: target?.id ?? null,
        suggestedCode: target?.code ?? null,
        suggestedName: target?.name ?? null,
      });
    }
    rows.sort((x, y) => x.fromCode.localeCompare(y.fromCode, "en", { numeric: true }) || (x.branchName ?? "").localeCompare(y.branchName ?? ""));
    return { companyId, asOf: asOf.toISOString().slice(0, 10), rows, legacyAccounts: legacy.length };
  }

  async execute(input: {
    companyId: string;
    entryDate: Date;
    mappings: BalanceTransferMapping[];
    switchPostingRoles: boolean;
    deactivateLegacy: boolean;
    by: string | null;
  }): Promise<{ entries: number; linesMoved: number; rolesSwitched: boolean; deactivated: number }> {
    return this.tx.run(async () => {
      const legacy = await this.legacyAccounts(input.companyId);
      const legacyById = new Map(legacy.map((a) => [a.id, a]));
      const balances = await this.balances(input.companyId, legacy.map((a) => a.id), input.entryDate);
      const key = (accountId: string, branchId: string | null) => `${accountId}|${branchId ?? ""}`;
      const balanceByKey = new Map(balances.map((b) => [key(b.accountId, b.branchId), b.net]));

      const lineGroups = new Map<string, { accountId: string; debit: number; credit: number }[]>();
      let moved = 0;
      for (const m of input.mappings) {
        const from = legacyById.get(m.fromAccountId);
        if (!from) throw new InvalidPostingAccountError("الحساب القديم مش من حسابات الدليل القديم للشركة دي");
        const net = balanceByKey.get(key(m.fromAccountId, m.branchId)) ?? 0;
        if (Math.abs(net) < 0.005) continue;
        const to = await this.accountRepo.findById(m.toAccountId);
        if (!to || to.companyId !== input.companyId) throw new InvalidPostingAccountError(`الحساب الجديد لـ ${from.code} مش من دليل الشركة دي`);
        if (!to.isPostable || !to.isActive) throw new InvalidPostingAccountError(`الحساب ${to.code} لازم يكون تفصيلي وفعّال`);
        if (to.id === from.id) throw new InvalidPostingAccountError(`الحساب ${from.code} مينفعش يتنقل لنفسه`);
        if (to.accountType !== from.account_type) {
          throw new InvalidPostingAccountError(`نوع الحساب ${to.code} مختلف عن ${from.code} - انقل لحساب من نفس النوع`);
        }
        const amount = round2(Math.abs(net));
        const group = lineGroups.get(m.branchId ?? "") ?? [];
        // الحساب القديم بيتقفل على صفر، والرصيد بيتنقل زي ما هو للحساب الجديد
        if (net > 0) group.push({ accountId: to.id, debit: amount, credit: 0 }, { accountId: from.id, debit: 0, credit: amount });
        else group.push({ accountId: from.id, debit: amount, credit: 0 }, { accountId: to.id, debit: 0, credit: amount });
        lineGroups.set(m.branchId ?? "", group);
        moved++;
      }
      if (moved === 0 && !input.switchPostingRoles) throw new InvalidPostingAccountError("مفيش أرصدة تتنقل بالاختيارات دي");

      const batch = randomUUID();
      let entries = 0;
      for (const [branch, lines] of lineGroups) {
        const entry = JournalEntry.register({
          companyId: input.companyId,
          entryDate: input.entryDate,
          sourceType: "balance_transfer",
          sourceId: `${batch}:${branch || "company"}`,
          branchId: branch || null,
          description: "قيد نقل أرصدة من الدليل القديم لشجرة الحسابات الجديدة",
          lines,
          createdBy: input.by,
        });
        if (await this.posting.postOnce(entry)) entries++;
      }

      if (input.switchPostingRoles) {
        await applyPostingDefaults(this.db, input.companyId, await this.defaultsFor(input.companyId), { includeManual: true, updatedBy: input.by });
      }

      let deactivated = 0;
      if (input.deactivateLegacy) {
        const after = await this.balances(input.companyId, legacy.map((a) => a.id), input.entryDate);
        const stillOpen = new Set(after.map((b) => b.accountId));
        for (const a of legacy) {
          if (stillOpen.has(a.id) || !a.is_active) continue;
          // حساب قديم لسه دور ترحيل بيرجعله (مفيش ربط جديد) مايتقفلش عشان الترحيل التلقائي مايقفش
          if (!input.switchPostingRoles && POSTING_ROLES.some((r) => r.legacyCode === a.code)) continue;
          const account = await this.accountRepo.findById(a.id);
          if (!account) continue;
          account.deactivate();
          await this.accountRepo.save(account);
          deactivated++;
        }
      }
      return { entries, linesMoved: moved, rolesSwitched: input.switchPostingRoles, deactivated };
    });
  }

  /** الدليل القديم = الحسابات التفصيلية اللي كودها من غير نقط، في شركة عندها شجرة جديدة. */
  private async legacyAccounts(companyId: string) {
    return this.db
      .select({ id: accounts.id, code: accounts.code, name: accounts.name, account_type: accounts.account_type, is_active: accounts.is_active })
      .from(accounts)
      .where(and(eq(accounts.company_id, companyId), eq(accounts.is_postable, true), notLike(accounts.code, "%.%"), sql`${accounts.code} ~ '^[0-9]+$'`, sql`length(${accounts.code}) >= 3`));
  }

  private async balances(companyId: string, accountIds: string[], asOf: Date): Promise<{ accountId: string; branchId: string | null; net: number }[]> {
    if (accountIds.length === 0) return [];
    const rows = await this.db
      .select({
        accountId: journalEntryLines.account_id,
        branchId: journalEntries.branch_id,
        net: sql<string>`sum(${journalEntryLines.debit}) - sum(${journalEntryLines.credit})`,
      })
      .from(journalEntryLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journal_entry_id))
      .where(
        and(
          inArray(journalEntries.status, ["POSTED", "REVERSED"]),
          eq(journalEntries.company_id, companyId),
          lte(journalEntries.entry_date, asOf),
          inArray(journalEntryLines.account_id, accountIds)
        )
      )
      .groupBy(journalEntryLines.account_id, journalEntries.branch_id);
    return rows.map((r) => ({ accountId: r.accountId, branchId: r.branchId, net: round2(Number(r.net)) })).filter((r) => Math.abs(r.net) >= 0.005);
  }

  private async defaultsFor(companyId: string): Promise<PostingDefault[]> {
    const company = await this.companies.findById(companyId);
    return company ? loadPostingDefaults()[company.code] ?? [] : [];
  }

  private suggestCode(legacyCode: string, branchName: string | null, defaults: PostingDefault[]): string | null {
    const role = POSTING_ROLES.find((r) => r.legacyCode === legacyCode);
    if (!role) return null;
    const d = defaults.find((x) => x.role === role.role);
    if (!d) return null;
    if (d.branches?.length) {
      const match = branchName ? d.branches.find((b) => branchName.includes(b.match)) : undefined;
      if (match) return match.code;
    }
    return d.code ?? null;
  }
}
