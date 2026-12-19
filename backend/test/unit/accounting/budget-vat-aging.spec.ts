import { ageSupplier, bucketOf } from "../../../src/contexts/accounting/application/services/supplier-aging.service";
import { splitInclusive } from "../../../src/contexts/accounting/application/services/vat.service";
import { favorableVariance } from "../../../src/contexts/accounting/application/services/budget.service";

describe("أعمار الموردين", () => {
  test("الشرايح", () => {
    expect([0, 30, 31, 60, 61, 90, 91, 400].map(bucketOf)).toEqual(["d0_30", "d0_30", "d31_60", "d31_60", "d61_90", "d61_90", "d90_plus", "d90_plus"]);
  });

  test("السداد بيقفل أقدم فاتورة الأول", () => {
    const r = ageSupplier(
      [
        { entryId: "a", date: "2024-01-01", description: null, net: 100 },
        { entryId: "b", date: "2024-03-01", description: null, net: 50 },
        { entryId: "p", date: "2024-03-05", description: null, net: -120 },
      ],
      "2024-03-31"
    );
    expect(r.balance).toBe(30);
    expect(r.openItems).toEqual([{ entryId: "b", date: "2024-03-01", description: null, amount: 50, remaining: 30, ageDays: 30, bucket: "d0_30" }]);
  });

  test("دفع زيادة = رصيد مقدم", () => {
    const r = ageSupplier(
      [
        { entryId: "a", date: "2024-01-01", description: null, net: 100 },
        { entryId: "p", date: "2024-01-05", description: null, net: -150 },
      ],
      "2024-02-01"
    );
    expect(r).toMatchObject({ balance: -50, advance: 50, openItems: [] });
  });
});

describe("الضريبة والموازنة", () => {
  test("فصل الضريبة من مبلغ شامل", () => {
    expect(splitInclusive(1140, 14)).toEqual({ net: 1000, vat: 140 });
    expect(splitInclusive(100, 14)).toEqual({ net: 87.72, vat: 12.28 });
  });

  test("الفرق في صالحنا", () => {
    expect(favorableVariance("REVENUE", 1000, 1200)).toBe(200);
    expect(favorableVariance("EXPENSE", 100, 150)).toBe(-50);
    expect(favorableVariance("COGS", 500, 400)).toBe(100);
  });
});
