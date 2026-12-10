import { eq } from "drizzle-orm";
import type { Database } from "../../../../shared/database/database.token";
import { branches } from "../../../branches/infrastructure/persistence/branches.tables";
import type { AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import type { Account } from "../../domain/account.aggregate";
import { AccountingInputError } from "../../domain/errors";

export const round2 = (n: number) => Math.round(n * 100) / 100;
export const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const dateStr = (d: Date) => d.toISOString().slice(0, 10);

export function assertPeriod(p: string, what = "الشهر"): void {
  if (!PERIOD_RE.test(p)) throw new AccountingInputError(`${what} لازم يكون بالشكل YYYY-MM`);
}

export function lastDayOf(period: string): Date {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0));
}

export function dayIn(period: string, day: number): Date {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}

/** الشهر رقم i (من صفر) بعد start */
export function addMonths(period: string, i: number): string {
  const [y, m] = period.split("-").map(Number);
  const t = y * 12 + (m - 1) + i;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

export function monthIndex(start: string, period: string): number {
  const [sy, sm] = start.split("-").map(Number);
  const [py, pm] = period.split("-").map(Number);
  return (py - sy) * 12 + (pm - sm);
}

/** قسط الشهر رقم i من total على months شهر - الشهر الأخير بياخد الفرق عشان المجموع يطلع مظبوط */
export function installment(total: number, months: number, i: number): number {
  const base = round2(total / months);
  return i === months - 1 ? round2(total - base * (months - 1)) : base;
}

export async function postableAccount(
  repo: AccountRepositoryPort,
  companyId: string,
  id: string,
  what: string,
  types?: Account["accountType"][]
): Promise<Account> {
  const a = await repo.findById(id);
  if (!a || a.companyId !== companyId) throw new AccountingInputError(`${what} مش من دليل الشركة دي`);
  if (!a.isPostable || !a.isActive) throw new AccountingInputError(`الحساب ${a.code} لازم يكون تفصيلي وفعّال`);
  if (types && !types.includes(a.accountType)) throw new AccountingInputError(`${what} (${a.code} ${a.name}) نوعه مش مناسب`);
  return a;
}

export async function assertBranch(db: Database, companyId: string, branchId: string | null): Promise<void> {
  if (!branchId) return;
  const [b] = await db.select({ companyId: branches.company_id }).from(branches).where(eq(branches.id, branchId)).limit(1);
  if (!b || b.companyId !== companyId) throw new AccountingInputError("الفرع مش تبع الشركة دي");
}
