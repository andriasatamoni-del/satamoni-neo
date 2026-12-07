import { computeAccountBalance, isCreditNormalAccount } from "../../../src/contexts/accounting/domain/accounting-reports";
import { buildBalanceSheet } from "../../../src/contexts/accounting/domain/accounting-reports";

describe("accounting-reports (قواعد الجانب الطبيعي للحساب)", () => {
  it("الالتزامات/حقوق الملكية/الإيرادات جانبها الطبيعي دائن", () => {
    expect(isCreditNormalAccount("LIABILITY")).toBe(true);
    expect(isCreditNormalAccount("EQUITY")).toBe(true);
    expect(isCreditNormalAccount("REVENUE")).toBe(true);
  });

  it("الأصول/تكلفة المبيعات/المصروفات جانبها الطبيعي مدين", () => {
    expect(isCreditNormalAccount("ASSET")).toBe(false);
    expect(isCreditNormalAccount("COGS")).toBe(false);
    expect(isCreditNormalAccount("EXPENSE")).toBe(false);
  });

  it("حساب مدين-طبيعي: الرصيد = مدين - دائن", () => {
    expect(computeAccountBalance("ASSET", 500, 200)).toBe(300);
    expect(computeAccountBalance("EXPENSE", 100, 100)).toBe(0);
  });

  it("حساب دائن-طبيعي: الرصيد = دائن - مدين", () => {
    expect(computeAccountBalance("REVENUE", 50, 800)).toBe(750);
    expect(computeAccountBalance("LIABILITY", 300, 300)).toBe(0);
  });
});

describe("buildBalanceSheet", () => {
  const row = (code: string, accountType: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "COGS" | "EXPENSE", balance: number) => ({
    accountId: code,
    code,
    name: code,
    accountType,
    balance,
  });

  test("assets equal liabilities + equity + the unclosed result, and contra assets reduce assets", () => {
    const sheet = buildBalanceSheet(
      [
        row("1.1.1", "ASSET", 10000),
        row("1.2.1", "ASSET", 50000),
        row("1.2.9", "ASSET", -5000),
        row("2.1.1", "LIABILITY", 8000),
        row("3.1", "EQUITY", 40000),
        row("4.1", "REVENUE", 20000),
        row("5.1", "COGS", 9000),
        row("6.1", "EXPENSE", 4000),
        row("6.2", "EXPENSE", 0),
      ],
      "2026-12-31",
      "c1"
    );
    expect(sheet.assets.total).toBe(55000);
    expect(sheet.assets.lines.map((l) => l.code)).toEqual(["1.1.1", "1.2.1", "1.2.9"]);
    expect(sheet.currentResult).toBe(7000);
    expect(sheet.totalLiabilitiesAndEquity).toBe(55000);
    expect(sheet.difference).toBe(0);
  });

  test("an unbalanced ledger shows the difference", () => {
    const sheet = buildBalanceSheet([row("1.1", "ASSET", 100), row("2.1", "LIABILITY", 60)], "2026-12-31", null);
    expect(sheet.difference).toBe(40);
  });
});
