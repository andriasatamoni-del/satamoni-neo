import { describe, expect, it } from "vitest";
import { changeOf, comparisonDate, comparisonRange, mergeByCode, shiftMonths } from "./statementCompare";

describe("statementCompare", () => {
  it("shiftMonths بياخد آخر يوم لو اليوم مش موجود", () => {
    expect(shiftMonths("2026-03-31", -1)).toBe("2026-02-28");
    expect(shiftMonths("2024-02-29", -12)).toBe("2023-02-28");
    expect(shiftMonths("2026-01-15", -2)).toBe("2025-11-15");
  });
  it("الفترة اللي قبلها: شهور كاملة بتتحرك بالشهور", () => {
    expect(comparisonRange("2026-03-01", "2026-03-31", "prev")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(comparisonRange("2026-01-01", "2026-03-31", "prev")).toEqual({ from: "2025-10-01", to: "2025-12-31" });
  });
  it("الفترة اللي قبلها: أيام بنفس الطول", () => {
    expect(comparisonRange("2026-03-11", "2026-03-20", "prev")).toEqual({ from: "2026-03-01", to: "2026-03-10" });
  });
  it("نفس الفترة السنة اللي فاتت", () => {
    expect(comparisonRange("2024-02-01", "2024-02-29", "year")).toEqual({ from: "2023-02-01", to: "2023-02-28" });
    expect(comparisonRange("2025-02-01", "2025-02-28", "year")).toEqual({ from: "2024-02-01", to: "2024-02-29" });
  });
  it("تاريخ مقارنة الميزانية", () => {
    expect(comparisonDate("2026-05-17", "prev")).toBe("2026-04-30");
    expect(comparisonDate("2026-05-31", "prev")).toBe("2026-04-30");
    expect(comparisonDate("2026-05-31", "year")).toBe("2025-05-31");
  });
  it("دمج السطور والتغيير", () => {
    const rows = mergeByCode(
      [{ code: "6.2.2", name: "كهربا", amount: 1200 }, { code: "6.2.1", name: "إيجار", amount: 5000 }],
      [{ code: "6.2.1", name: "إيجار", amount: 5000 }, { code: "6.2.3", name: "مية", amount: 300 }],
      (l) => l.amount
    );
    expect(rows.map((r) => [r.code, r.current, r.previous, r.change, r.changePct])).toEqual([
      ["6.2.1", 5000, 5000, 0, 0],
      ["6.2.2", 1200, 0, 1200, null],
      ["6.2.3", 0, 300, -300, -100],
    ]);
    expect(changeOf(-50, -100)).toEqual({ change: 50, changePct: 50 });
  });
});
