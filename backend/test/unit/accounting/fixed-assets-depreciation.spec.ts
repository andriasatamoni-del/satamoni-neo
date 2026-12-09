import { dueDepreciation, monthsBetween, nextPeriod } from "../../../src/contexts/accounting/application/services/fixed-assets.service";
import { cashFlowSection } from "../../../src/contexts/accounting/application/services/cash-flow.service";

const asset = { cost: 1000, salvage: 0, life: 3, opening: 0, start: "2024-11" };

describe("الإهلاك بالقسط الثابت", () => {
  test("الشهور", () => {
    expect(nextPeriod("2024-12")).toBe("2025-01");
    expect(monthsBetween("2024-11", "2025-01")).toBe(3);
    expect(monthsBetween("2025-02", "2025-01")).toBe(0);
  });

  test("القسط الشهري، وآخر شهر بياخد فرق التقريب", () => {
    expect(dueDepreciation(asset, { total: 0, months: 0, lastPeriod: null }, "2024-11")).toEqual({ months: 1, amount: 333.33 });
    expect(dueDepreciation(asset, { total: 666.66, months: 2, lastPeriod: "2024-12" }, "2025-01")).toEqual({ months: 1, amount: 333.34 });
    expect(dueDepreciation(asset, { total: 1000, months: 3, lastPeriod: "2025-01" }, "2025-02")).toEqual({ months: 0, amount: 0 });
  });

  test("قبل بداية الإهلاك مفيش قسط، والأصل المتسجّل متأخر بياخد الشهور اللي فاتت مرة واحدة", () => {
    expect(dueDepreciation(asset, { total: 0, months: 0, lastPeriod: null }, "2024-10")).toEqual({ months: 0, amount: 0 });
    expect(dueDepreciation(asset, { total: 0, months: 0, lastPeriod: null }, "2025-06")).toEqual({ months: 8, amount: 1000 });
  });

  test("الإهلاك السابق بيقلل الباقي ومايعديش القيمة القابلة للإهلاك", () => {
    const old = { cost: 6000, salvage: 600, life: 24, opening: 5200, start: "2025-01" };
    expect(dueDepreciation(old, { total: 0, months: 0, lastPeriod: null }, "2025-01")).toEqual({ months: 1, amount: 200 });
  });
});

describe("تصنيف التدفقات النقدية", () => {
  test.each([
    ["4.1.2", "REVENUE", "operating"],
    ["2.1.1.1.01", "LIABILITY", "operating"],
    ["1.2.1", "ASSET", "investing"],
    ["1.1.6.4", "ASSET", "operating"],
    ["3.1", "EQUITY", "financing"],
    ["2.2.1", "LIABILITY", "financing"],
    ["1400", "ASSET", "operating"],
  ])("%s %s -> %s", (code, accountType, section) => {
    expect(cashFlowSection({ code, accountType })).toBe(section);
  });
});
