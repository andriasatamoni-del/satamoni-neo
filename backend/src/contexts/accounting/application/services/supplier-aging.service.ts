import { Inject, Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";

const round2 = (n: number) => Math.round(n * 100) / 100;
const DAY = 86_400_000;

export const AGING_BUCKETS = [
  { key: "d0_30", label: "لحد 30 يوم", min: 0, max: 30 },
  { key: "d31_60", label: "31 - 60 يوم", min: 31, max: 60 },
  { key: "d61_90", label: "61 - 90 يوم", min: 61, max: 90 },
  { key: "d90_plus", label: "أكتر من 90 يوم", min: 91, max: Infinity },
] as const;
export type AgingBucketKey = (typeof AGING_BUCKETS)[number]["key"];

export interface SupplierMovement {
  entryId: string;
  date: string; // YYYY-MM-DD
  description: string | null;
  /** + فاتورة/استحقاق للمورد، - سداد أو مرتجع */
  net: number;
}

export interface OpenItem {
  entryId: string;
  date: string;
  description: string | null;
  amount: number;
  remaining: number;
  ageDays: number;
  bucket: AgingBucketKey;
}

export interface SupplierAgingRow {
  supplierId: string;
  name: string;
  balance: number;
  buckets: Record<AgingBucketKey, number>;
  /** دفعات زيادة عن المستحق (رصيد مدين للمورد) */
  advance: number;
  oldestOpenDate: string | null;
  lastPaymentDate: string | null;
  openItems: OpenItem[];
}

export interface SupplierAgingReport {
  asOf: string;
  buckets: { key: AgingBucketKey; label: string }[];
  suppliers: SupplierAgingRow[];
  totals: { balance: number; advance: number; buckets: Record<AgingBucketKey, number> };
}

const emptyBuckets = (): Record<AgingBucketKey, number> => ({ d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 });

export function bucketOf(ageDays: number): AgingBucketKey {
  return AGING_BUCKETS.find((b) => ageDays <= b.max)!.key;
}

/**
 * أعمار رصيد مورد بطريقة الوارد أولًا يُسدد أولًا: كل السداد والمرتجعات بتتخصم من أقدم الفواتير،
 * واللي يفضل مفتوح بيتوزع على الشرايح حسب عمره من تاريخ القيد.
 */
export function ageSupplier(movements: SupplierMovement[], asOf: string): Omit<SupplierAgingRow, "supplierId" | "name"> {
  const asOfMs = Date.parse(`${asOf}T00:00:00Z`);
  const credits = movements.filter((m) => m.net > 0).sort((a, b) => a.date.localeCompare(b.date) || a.entryId.localeCompare(b.entryId));
  let paid = round2(movements.filter((m) => m.net < 0).reduce((s, m) => s - m.net, 0));
  const lastPayment = movements.filter((m) => m.net < 0).map((m) => m.date).sort().pop() ?? null;

  const openItems: OpenItem[] = [];
  for (const c of credits) {
    const applied = Math.min(paid, c.net);
    paid = round2(paid - applied);
    const remaining = round2(c.net - applied);
    if (remaining <= 0) continue;
    const ageDays = Math.max(0, Math.floor((asOfMs - Date.parse(`${c.date}T00:00:00Z`)) / DAY));
    openItems.push({ entryId: c.entryId, date: c.date, description: c.description, amount: round2(c.net), remaining, ageDays, bucket: bucketOf(ageDays) });
  }
  const buckets = emptyBuckets();
  for (const i of openItems) buckets[i.bucket] = round2(buckets[i.bucket] + i.remaining);
  const open = round2(openItems.reduce((s, i) => s + i.remaining, 0));
  return {
    balance: round2(open - paid),
    buckets,
    advance: paid,
    oldestOpenDate: openItems[0]?.date ?? null,
    lastPaymentDate: lastPayment,
    openItems: openItems.reverse(),
  };
}

// أعمار أرصدة الموردين: من سطور القيود المربوطة بمورد (نفس مصدر رصيد المورد في شاشة الموردين).
@Injectable()
export class SupplierAgingService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async report(companyId: string, asOf: Date): Promise<SupplierAgingReport> {
    const asOfS = asOf.toISOString().slice(0, 10);
    // القيد المعكوس وعكسه بيتشالوا الاتنين لو العكس حصل لحد التاريخ، عشان مايتحسبش العكس كأنه سداد
    const rows = await this.db.execute<{ supplier_id: string; name: string; entry_id: string; entry_date: string; description: string | null; net: string }>(sql`
      select s.id as supplier_id, s.name, je.id as entry_id, je.entry_date::text as entry_date, je.description,
             sum(l.credit - l.debit) as net
        from journal_entry_lines l
        join journal_entries je on je.id = l.journal_entry_id
        join suppliers s on s.id::text = l.reference_id
       where l.reference_type = 'supplier'
         and je.company_id = ${companyId}::uuid
         and je.status in ('POSTED', 'REVERSED')
         and je.entry_date <= ${asOfS}::date
         and je.reversal_of_entry_id is null
         and not exists (
           select 1 from journal_entries r
            where r.reversal_of_entry_id = je.id and r.status <> 'DRAFT' and r.entry_date <= ${asOfS}::date)
       group by s.id, s.name, je.id, je.entry_date, je.description
      having sum(l.credit - l.debit) <> 0`);

    const bySupplier = new Map<string, { name: string; movements: SupplierMovement[] }>();
    for (const r of rows.rows) {
      const s = bySupplier.get(r.supplier_id) ?? { name: r.name, movements: [] };
      s.movements.push({ entryId: r.entry_id, date: r.entry_date.slice(0, 10), description: r.description, net: round2(Number(r.net)) });
      bySupplier.set(r.supplier_id, s);
    }

    const suppliers: SupplierAgingRow[] = [];
    for (const [supplierId, s] of bySupplier) {
      const aged = ageSupplier(s.movements, asOfS);
      if (aged.balance === 0 && aged.advance === 0) continue;
      suppliers.push({ supplierId, name: s.name, ...aged });
    }
    suppliers.sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));

    const totals = { balance: 0, advance: 0, buckets: emptyBuckets() };
    for (const s of suppliers) {
      totals.balance = round2(totals.balance + s.balance);
      totals.advance = round2(totals.advance + s.advance);
      for (const b of AGING_BUCKETS) totals.buckets[b.key] = round2(totals.buckets[b.key] + s.buckets[b.key]);
    }
    return { asOf: asOfS, buckets: AGING_BUCKETS.map((b) => ({ key: b.key, label: b.label })), suppliers, totals };
  }
}
