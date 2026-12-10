const round2 = (n: number) => Math.round(n * 100) / 100;

export const AGING_BUCKETS = ["current", "d1_30", "d31_60", "d61_90", "over90"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];
export type AgingTotals = Record<AgingBucket, number>;

export function emptyAging(): AgingTotals {
  return { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, over90: 0 };
}

export function bucketFor(dueDate: string, asOf: string): AgingBucket {
  const days = Math.floor((Date.parse(asOf) - Date.parse(dueDate)) / 86_400_000);
  if (days <= 0) return "current";
  if (days <= 30) return "d1_30";
  if (days <= 60) return "d31_60";
  if (days <= 90) return "d61_90";
  return "over90";
}

/**
 * أعمار ديون عميل بطريقة الوارد أولاً يُسدد أولاً: التحصيلات والإشعارات الدائنة بتقفل أقدم فاتورة (بتاريخ الاستحقاق) الأول،
 * واللي يفضل من كل فاتورة بيتحط في الشريحة حسب عدد الأيام بعد الاستحقاق.
 * لو التحصيلات أكبر من الفواتير، الزيادة بتطلع رصيد دائن (credit) بدل ما تتوزع.
 */
export function fifoAging(invoices: { dueDate: string; amount: number }[], totalCredits: number, asOf: string): { buckets: AgingTotals; credit: number; overdue: number } {
  const sorted = [...invoices].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  let left = round2(totalCredits);
  const buckets = emptyAging();
  for (const inv of sorted) {
    const paid = Math.min(left, inv.amount);
    left = round2(left - paid);
    const open = round2(inv.amount - paid);
    if (open > 0) {
      const b = bucketFor(inv.dueDate, asOf);
      buckets[b] = round2(buckets[b] + open);
    }
  }
  const overdue = round2(buckets.d1_30 + buckets.d31_60 + buckets.d61_90 + buckets.over90);
  return { buckets, credit: left, overdue };
}
