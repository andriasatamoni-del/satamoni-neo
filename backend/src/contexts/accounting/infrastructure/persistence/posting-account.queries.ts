import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import type { Executor } from "../../../../shared/database/database.token";
import { branches } from "../../../branches/infrastructure/persistence/branches.tables";
import { companies } from "../../../companies/infrastructure/persistence/companies.tables";
import { POSTING_ROLE, postingRoleDefinition, type PostingRole } from "../../domain/posting-role";
import { accounts, companyPostingAccounts } from "./accounting.tables";

export async function resolvePostingAccountId(db: Executor, role: PostingRole, companyId: string, branchId: string | null): Promise<string | null> {
  const [mapped] = await db
    .select({ account_id: companyPostingAccounts.account_id })
    .from(companyPostingAccounts)
    .innerJoin(accounts, eq(accounts.id, companyPostingAccounts.account_id))
    .where(
      and(
        eq(companyPostingAccounts.company_id, companyId),
        eq(companyPostingAccounts.role, role),
        eq(accounts.is_active, true),
        branchId
          ? or(eq(companyPostingAccounts.branch_id, branchId), isNull(companyPostingAccounts.branch_id))
          : isNull(companyPostingAccounts.branch_id)
      )
    )
    .orderBy(sql`${companyPostingAccounts.branch_id} IS NULL`)
    .limit(1);
  if (mapped) return mapped.account_id;
  const { legacyCode } = postingRoleDefinition(role);
  if (!legacyCode) return null;
  const [legacy] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.company_id, companyId), eq(accounts.code, legacyCode), eq(accounts.is_active, true)))
    .limit(1);
  return legacy?.id ?? null;
}

export const REQUIRED_POSTING_ROLES: { role: PostingRole; purpose: string }[] = [
  { role: POSTING_ROLE.CASH, purpose: "الكاش - قيد البيع وتصحيح الدفع" },
  { role: POSTING_ROLE.SALES_REVENUE, purpose: "إيراد المبيعات - قيد البيع" },
  { role: POSTING_ROLE.COGS, purpose: "تكلفة البضاعة المباعة (COGS)" },
  { role: POSTING_ROLE.INVENTORY, purpose: "المخزون - COGS والمشتريات والاستلام" },
  { role: POSTING_ROLE.SUPPLIER_PAYABLE, purpose: "الموردين (دائنون) - استلام البضاعة وفروق الفواتير" },
  { role: POSTING_ROLE.SALARIES_PAYABLE, purpose: "رواتب مستحقة - اعتماد الرواتب" },
  { role: POSTING_ROLE.SALARIES_EXPENSE, purpose: "مصروف الرواتب - اعتماد الرواتب" },
  { role: POSTING_ROLE.CASH_VARIANCE, purpose: "فروق كاش - تصحيح الدفع وفروق الشيفت والسائقين" },
  { role: POSTING_ROLE.OPENING_BALANCE_EQUITY, purpose: "أرصدة افتتاحية (حقوق ملكية) - رصيد أول المدة للمخزون" },
];

export interface ChartReadinessRow {
  companyId: string;
  companyName: string;
  role: PostingRole;
  code: string;
  purpose: string;
  present: boolean;
}

export async function checkChartOfAccounts(db: Executor, companyId?: string | null): Promise<ChartReadinessRow[]> {
  const companyRows = await db
    .select({ id: companies.id, name: companies.name })
    .from(companies)
    .where(companyId ? eq(companies.id, companyId) : eq(companies.is_active, true))
    .orderBy(asc(companies.created_at), asc(companies.code));
  const result: ChartReadinessRow[] = [];
  for (const company of companyRows) {
    const companyBranches = await db.select({ id: branches.id }).from(branches).where(eq(branches.company_id, company.id));
    for (const { role, purpose } of REQUIRED_POSTING_ROLES) {
      let present = !!(await resolvePostingAccountId(db, role, company.id, null));
      if (!present && companyBranches.length > 0) {
        present = true;
        for (const b of companyBranches) {
          if (!(await resolvePostingAccountId(db, role, company.id, b.id))) {
            present = false;
            break;
          }
        }
      }
      result.push({ companyId: company.id, companyName: company.name, role, code: postingRoleDefinition(role).legacyCode ?? role, purpose, present });
    }
  }
  return result;
}
