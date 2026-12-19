import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest, ApiError } from "../../shared/api/client";
import { Button } from "../../shared/ui/Button";
import { Input } from "../../shared/ui/Field";
import { withCompany } from "../../shared/company/CompanyContext";

type FiscalYearPreview = {
  year: number;
  closed: { netIncome: number; journalEntryId: string; closedAt?: string } | null;
  openMonths: number[];
  revenue: number;
  cogs: number;
  expenses: number;
  netIncome: number;
  lineCount: number;
  retainedEarnings: { code: string; name: string } | null;
  closingDate: string;
  closingMonthClosed: boolean;
  blockers: string[];
  laterClosedYear: number | null;
};

const fmt = (n: number) => n.toLocaleString("ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function FiscalYearClosePanel({ year, companyId, canClose }: { year: number; companyId: string | null; canClose: boolean }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [reopenReason, setReopenReason] = useState("");
  const [showReopen, setShowReopen] = useState(false);

  const previewQuery = useQuery({
    queryKey: ["accounting", "fiscal-year-preview", year, companyId],
    queryFn: () => apiRequest<FiscalYearPreview>(withCompany(`/accounting/fiscal-year-closings/preview?year=${year}`, companyId)),
    enabled: year >= 2000 && year <= 2100,
  });

  const onDone = () => {
    setError(null);
    setShowReopen(false);
    setReopenReason("");
    queryClient.invalidateQueries({ queryKey: ["accounting"] });
  };
  const onError = (err: unknown) => setError(err instanceof ApiError ? err.message : "حصل خطأ غير متوقع");

  const closeMutation = useMutation({
    mutationFn: () => apiRequest("/accounting/fiscal-year-closings", { method: "POST", body: { year, companyId: companyId ?? undefined } }),
    onSuccess: onDone,
    onError,
  });
  const reopenMutation = useMutation({
    mutationFn: () => apiRequest(`/accounting/fiscal-year-closings/${year}/reopen`, { method: "POST", body: { reason: reopenReason.trim(), companyId: companyId ?? undefined } }),
    onSuccess: onDone,
    onError,
  });

  const p = previewQuery.data;
  if (previewQuery.isLoading) return <p className="text-sm text-slate-500">بيحسب معاينة الإقفال...</p>;
  if (!p) return previewQuery.error ? <p className="text-sm text-red-700">{previewQuery.error instanceof ApiError ? previewQuery.error.message : "تعذر تحميل المعاينة"}</p> : null;

  if (p.closed) {
    return (
      <div className="space-y-2">
        <p className="text-sm font-semibold text-emerald-700">
          سنة {year} مقفولة - صافي الربح المرحّل للأرباح المحتجزة: {fmt(p.closed.netIncome)}ج
        </p>
        {canClose && (p.laterClosedYear ? (
          <p className="text-xs text-slate-500">مينفعش تتفتح تاني لأن سنة {p.laterClosedYear} مقفولة بعدها - افتح الأحدث الأول.</p>
        ) : showReopen ? (
          <div className="flex flex-wrap items-center gap-2">
            <Input value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} placeholder="سبب إعادة الفتح (إجباري)" className="max-w-sm" />
            <Button variant="danger" disabled={reopenReason.trim().length < 3 || reopenMutation.isPending} onClick={() => reopenMutation.mutate()}>
              تأكيد إعادة الفتح
            </Button>
            <Button variant="secondary" onClick={() => setShowReopen(false)}>إلغاء</Button>
            <p className="w-full text-xs text-slate-500">هيتعمل قيد عكسي لقيد الإقفال بتاريخ النهارده، وبعد ما تصلح تقدر تقفل السنة تاني. الشهور المقفولة بتفضل مقفولة.</p>
          </div>
        ) : (
          <Button variant="secondary" onClick={() => setShowReopen(true)}>إعادة فتح السنة</Button>
        ))}
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{error}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <Stat label="الإيرادات" value={p.revenue} />
        <Stat label="تكلفة المبيعات" value={p.cogs} />
        <Stat label="المصروفات" value={p.expenses} />
        <Stat label={p.netIncome >= 0 ? "صافي الربح" : "صافي الخسارة"} value={p.netIncome} strong />
      </div>
      <p className="text-xs text-slate-600">
        قيد الإقفال هيتعمل بتاريخ {p.closingDate} ويصفّر {p.lineCount} حساب إيرادات ومصروفات
        {p.retainedEarnings ? ` ويرحّل الصافي لحساب ${p.retainedEarnings.code} - ${p.retainedEarnings.name}` : ""}.
      </p>
      {p.blockers.length > 0 && (
        <ul className="list-inside list-disc rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {p.blockers.map((b) => <li key={b}>{b}</li>)}
        </ul>
      )}
      {canClose && (
        <Button onClick={() => closeMutation.mutate()} disabled={closeMutation.isPending || p.blockers.length > 0}>
          قفل السنة المالية {year}
        </Button>
      )}
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{error}</p>}
    </div>
  );
}

function Stat({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className="rounded-lg border border-slate-100 px-3 py-2">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={strong ? (value >= 0 ? "font-bold text-emerald-700" : "font-bold text-red-700") : "font-semibold"}>{fmt(value)}</div>
    </div>
  );
}
