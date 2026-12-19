import { describe, expect, it } from "vitest";
import { parseStatement } from "./BankReconciliationPanel";

describe("parseStatement", () => {
  it("بيقرا مبلغ واحد بإشارة ويسيب العناوين", () => {
    const r = parseStatement("التاريخ\tالبيان\tالمبلغ\n2026-05-03\tإيداع\t1,500.00\n05/05/2026\tعمولة\t-35");
    expect(r.ignored).toBe(1);
    expect(r.lines).toEqual([
      { date: "2026-05-03", description: "إيداع", reference: undefined, amount: 1500 },
      { date: "2026-05-05", description: "عمولة", reference: undefined, amount: -35 },
    ]);
  });
  it("بيقرا عمودين سحب وإيداع", () => {
    const r = parseStatement("1/6/2026\tشيك\tCHQ12\t200\t\n2/6/2026\tتحويل\t\t\t900");
    expect(r.lines.map((l) => [l.date, l.reference, l.amount])).toEqual([
      ["2026-06-01", "CHQ12", -200],
      ["2026-06-02", undefined, 900],
    ]);
  });
});
