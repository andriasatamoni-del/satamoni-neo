import { describe, expect, it } from "vitest";
import { currentQuarter, previousQuarter } from "./WithholdingTaxPanel";

describe("أرباع السنة لضرائب الخصم", () => {
  it("الربع الحالي والسابق", () => {
    expect(currentQuarter("2026-05-10")).toBe("2026-Q2");
    expect(previousQuarter("2026-05-10")).toBe("2026-Q1");
    expect(previousQuarter("2026-02-01")).toBe("2025-Q4");
    expect(currentQuarter("2026-12-31")).toBe("2026-Q4");
  });
});
