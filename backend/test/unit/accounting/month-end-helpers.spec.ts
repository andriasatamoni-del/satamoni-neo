import { addMonths, installment, monthIndex } from "../../../src/contexts/accounting/application/services/month-end-helpers";
import { oldestOpen } from "../../../src/contexts/accounting/application/services/custody.service";

describe("month-end helpers", () => {
  test("addMonths / monthIndex عبر السنين", () => {
    expect(addMonths("2026-11", 0)).toBe("2026-11");
    expect(addMonths("2026-11", 3)).toBe("2027-02");
    expect(monthIndex("2026-11", "2027-02")).toBe(3);
  });

  test("القسط الشهري: آخر شهر بياخد الكسور والمجموع مظبوط", () => {
    const parts = [0, 1, 2].map((i) => installment(10000, 3, i));
    expect(parts).toEqual([3333.33, 3333.33, 3333.34]);
    expect(parts.reduce((a, b) => a + b, 0)).toBeCloseTo(10000, 2);
  });

  test("أقدم صرف عهدة مفتوح بالترتيب (FIFO)", () => {
    const d = (s: string) => new Date(`${s}T00:00:00Z`);
    expect(oldestOpen([])).toBeNull();
    expect(
      oldestOpen([
        { kind: "ISSUE", date: d("2026-01-01"), amount: 1000 },
        { kind: "ISSUE", date: d("2026-02-01"), amount: 500 },
        { kind: "SETTLE", date: d("2026-02-10"), amount: 1000 },
      ])
    ).toBe("2026-02-01");
    expect(
      oldestOpen([
        { kind: "ISSUE", date: d("2026-01-01"), amount: 1000 },
        { kind: "RETURN", date: d("2026-01-05"), amount: 1000 },
      ])
    ).toBeNull();
  });
});
