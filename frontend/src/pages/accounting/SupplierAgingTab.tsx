import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "../../shared/api/client";
import { useCompany, withCompany } from "../../shared/company/CompanyContext";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Field, Input } from "../../shared/ui/Field";
import { EmptyState, TBody, TD, TH, THead, TR, Table } from "../../shared/ui/Table";

type BucketKey = "d0_30" | "d31_60" | "d61_90" | "d90_plus";
interface OpenItem { entryId: string; date: string; description: string | null; amount: number; remaining: number; ageDays: number; bucket: BucketKey }
interface SupplierRow {
  supplierId: string;
  name: string;
  balance: number;
  buckets: Record<BucketKey, number>;
  advance: number;
  oldestOpenDate: string | null;
  lastPaymentDate: string | null;
  openItems: OpenItem[];
}
interface AgingReport {
  asOf: string;
  buckets: { key: BucketKey; label: string }[];
  suppliers: SupplierRow[];
  totals: { balance: number; advance: number; buckets: Record<BucketKey, number> };
}

const money = (n: number) => new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
const BUCKET_TONE: Record<BucketKey, string> = { d0_30: "", d31_60: "text-amber-700", d61_90: "text-orange-700", d90_plus: "text-red-700 font-semibold" };

// أعمار أرصدة الموردين: المستحق لكل مورد متقسم حسب عمر الفاتورة (السداد بيتخصم من أقدم فاتورة الأول).
export function SupplierAgingTab() {
  const { companyId, isGroupView } = useCompany();
  const [asOf, setAsOf] = useState(new Date().toISOString().slice(0, 10));
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["accounting", "reports", "supplier-aging", asOf, companyId],
    queryFn: () => apiRequest<AgingReport>(withCompany(`/accounting/reports/supplier-aging?asOf=${asOf}`, companyId)),
    enabled: !isGroupView,
  });
  if (isGroupView) return <EmptyState>اختار شركة - أعمار الموردين بتتعمل لكل شركة لوحدها</EmptyState>;
  const data = query.data;
  const rows = data?.suppliers.filter((s) => !search || s.name.includes(search.trim())) ?? [];

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>أعمار أرصدة الموردين</CardTitle>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="في تاريخ"><Input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} /></Field>
          <Field label="بحث"><Input value={search} placeholder="اسم المورد" onChange={(e) => setSearch(e.target.value)} /></Field>
        </div>
      </CardHeader>
      <CardBody className="space-y-3">
        {!data ? (
          <p className="text-sm text-slate-500">{query.isError ? "مقدرناش نجيب التقرير" : "جاري التحميل..."}</p>
        ) : data.suppliers.length === 0 ? (
          <EmptyState>مفيش أرصدة مستحقة لموردين في التاريخ ده</EmptyState>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <Stat label="إجمالي المستحق" value={data.totals.balance} strong />
              {data.buckets.map((b) => (
                <Stat key={b.key} label={b.label} value={data.totals.buckets[b.key]} className={BUCKET_TONE[b.key]} />
              ))}
            </div>
            <div className="overflow-x-auto">
              <Table>
                <THead>
                  <TR>
                    <TH>المورد</TH>
                    <TH>الرصيد</TH>
                    {data.buckets.map((b) => (
                      <TH key={b.key}>{b.label}</TH>
                    ))}
                    <TH>أقدم فاتورة مفتوحة</TH>
                    <TH>آخر سداد</TH>
                  </TR>
                </THead>
                <TBody>
                  {rows.map((s) => (
                    <Fragment key={s.supplierId}>
                      <TR className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen(open === s.supplierId ? null : s.supplierId)}>
                        <TD className="font-medium">{s.name}</TD>
                        <TD className="font-mono font-semibold">
                          {money(s.balance)}
                          {s.advance > 0 && <span className="block text-xs font-normal text-emerald-700">مدفوع مقدم {money(s.advance)}</span>}
                        </TD>
                        {data.buckets.map((b) => (
                          <TD key={b.key} className={`font-mono ${BUCKET_TONE[b.key]}`}>{s.buckets[b.key] ? money(s.buckets[b.key]) : ""}</TD>
                        ))}
                        <TD className="text-xs">{s.oldestOpenDate ?? "-"}</TD>
                        <TD className="text-xs">{s.lastPaymentDate ?? "-"}</TD>
                      </TR>
                      {open === s.supplierId &&
                        s.openItems.map((i) => (
                          <TR key={i.entryId} className="bg-slate-50 text-xs">
                            <TD className="ps-6 text-slate-600" colSpan={2}>{i.date} - {i.description ?? "قيد"}</TD>
                            <TD colSpan={data.buckets.length} className="text-slate-600">
                              أصل الفاتورة {money(i.amount)} · الباقي <span className="font-mono font-semibold">{money(i.remaining)}</span> · عمرها {i.ageDays} يوم
                            </TD>
                            <TD colSpan={2} />
                          </TR>
                        ))}
                    </Fragment>
                  ))}
                </TBody>
              </Table>
            </div>
            <p className="text-xs text-slate-500">
              الرصيد من القيود المربوطة بالمورد (استلام بضاعة، مصروفات آجل، سداد، مرتجعات). السداد بيتخصم من أقدم فاتورة، والعمر محسوب من تاريخ القيد.
              دوس على المورد عشان تشوف الفواتير المفتوحة.
            </p>
          </>
        )}
      </CardBody>
    </Card>
  );
}

function Stat({ label, value, strong, className = "" }: { label: string; value: number; strong?: boolean; className?: string }) {
  return (
    <div className="rounded border border-slate-200 p-2">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`font-mono ${strong ? "text-lg font-bold" : ""} ${className}`}>{money(value)}</div>
    </div>
  );
}
