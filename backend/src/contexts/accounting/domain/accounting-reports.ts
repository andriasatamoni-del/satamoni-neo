import type { AccountType } from "./account.aggregate";

// ميزان المراجعة/دفتر الأستاذ/قائمة الدخل كلهم بيعتمدوا على نفس قاعدة "الجانب الطبيعي" للحساب:
// الالتزامات/حقوق الملكية/الإيرادات جانبها الطبيعي دائن (الرصيد = دائن - مدين)، والباقي (أصول/تكلفة
// المبيعات/مصروفات) جانبها الطبيعي مدين (الرصيد = مدين - دائن) - قاعدة محاسبية قياسية، مفيش تخصيص هنا
const CREDIT_NORMAL_TYPES: ReadonlySet<AccountType> = new Set(["LIABILITY", "EQUITY", "REVENUE"]);

export function isCreditNormalAccount(accountType: AccountType): boolean {
  return CREDIT_NORMAL_TYPES.has(accountType);
}

export function computeAccountBalance(accountType: AccountType, totalDebit: number, totalCredit: number): number {
  return isCreditNormalAccount(accountType) ? totalCredit - totalDebit : totalDebit - totalCredit;
}

export interface BalanceSheetLine {
  accountId: string;
  code: string;
  name: string;
  balance: number;
}

export interface BalanceSheetSection {
  lines: BalanceSheetLine[];
  total: number;
}

export interface BalanceSheet {
  asOf: string;
  companyId: string | null;
  assets: BalanceSheetSection;
  liabilities: BalanceSheetSection;
  equity: BalanceSheetSection;
  /** Revenue minus cost of sales and expenses not yet closed into retained earnings. */
  currentResult: number;
  totalLiabilitiesAndEquity: number;
  /** Assets minus (liabilities + equity + current result); 0 when the books balance. */
  difference: number;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

// الميزانية (قائمة المركز المالي) من أرصدة ميزان المراجعة في تاريخ معيّن: الأصول = الخصوم + حقوق الملكية + نتيجة الفترة
// اللي لسه ماتقفلتش. الحسابات المقابلة (زي مجمع الإهلاك) رصيدها بيطلع بالسالب وبيقلّل القسم بتاعه تلقائيا.
export function buildBalanceSheet(
  rows: { accountId: string; code: string; name: string; accountType: AccountType; balance: number }[],
  asOf: string,
  companyId: string | null
): BalanceSheet {
  const section = (type: AccountType): BalanceSheetSection => {
    const lines = rows
      .filter((r) => r.accountType === type && round2(r.balance) !== 0)
      .map((r) => ({ accountId: r.accountId, code: r.code, name: r.name, balance: round2(r.balance) }));
    return { lines, total: round2(lines.reduce((sum, l) => sum + l.balance, 0)) };
  };
  const sumOf = (type: AccountType) => rows.filter((r) => r.accountType === type).reduce((sum, r) => sum + r.balance, 0);
  const assets = section("ASSET");
  const liabilities = section("LIABILITY");
  const equity = section("EQUITY");
  const currentResult = round2(sumOf("REVENUE") - sumOf("COGS") - sumOf("EXPENSE"));
  const totalLiabilitiesAndEquity = round2(liabilities.total + equity.total + currentResult);
  return {
    asOf,
    companyId,
    assets,
    liabilities,
    equity,
    currentResult,
    totalLiabilitiesAndEquity,
    difference: round2(assets.total - totalLiabilitiesAndEquity),
  };
}
