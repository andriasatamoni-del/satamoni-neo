import { bucketFor, fifoAging } from "../../../src/contexts/accounting/application/services/credit-aging";

describe("أعمار ديون عملاء الآجل (FIFO)", () => {
  test("الشريحة حسب الأيام بعد الاستحقاق", () => {
    expect(bucketFor("2026-03-31", "2026-03-31")).toBe("current");
    expect(bucketFor("2026-04-10", "2026-03-31")).toBe("current");
    expect(bucketFor("2026-03-01", "2026-03-31")).toBe("d1_30");
    expect(bucketFor("2026-01-31", "2026-03-31")).toBe("d31_60");
    expect(bucketFor("2026-01-01", "2026-03-31")).toBe("d61_90");
    expect(bucketFor("2025-12-01", "2026-03-31")).toBe("over90");
  });

  test("التحصيل بيقفل أقدم فاتورة استحقاقاً الأول", () => {
    const r = fifoAging(
      [
        { dueDate: "2026-03-20", amount: 300 },
        { dueDate: "2025-12-01", amount: 500 },
        { dueDate: "2026-04-15", amount: 200 },
      ],
      600,
      "2026-03-31"
    );
    expect(r.buckets).toEqual({ current: 200, d1_30: 200, d31_60: 0, d61_90: 0, over90: 0 });
    expect(r.overdue).toBe(200);
    expect(r.credit).toBe(0);
  });

  test("التحصيل الزيادة بيطلع رصيد دائن", () => {
    const r = fifoAging([{ dueDate: "2026-03-01", amount: 100 }], 150.5, "2026-03-31");
    expect(r.buckets.d1_30).toBe(0);
    expect(r.credit).toBe(50.5);
  });
});
