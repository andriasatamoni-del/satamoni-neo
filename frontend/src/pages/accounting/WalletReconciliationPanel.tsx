import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest, ApiError } from "../../shared/api/client";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Button } from "../../shared/ui/Button";
import { Field, Input, Select } from "../../shared/ui/Field";
import { TBody, TD, TH, THead, TR, Table } from "../../shared/ui/Table";
import type { ChartAccount } from "./ChartOfAccountsTree";

type Channel = "instapay" | "orange_cash";
interface WalletReport {
  account: { id: string; code: string; name: string } | null;
  ledger: { opening: number; salesDebits: number; otherDebits: number; credits: number; closing: number };
  system: { count: number; total: number; unmatchedCount: number; unmatchedTotal: number };
  statement: { count: number; total: number; matchedTotal: number; unmatchedCount: number; unmatchedTotal: number };
  postingGap: number;
  statementGap: number;
  transfers: { id: string; date: string; description: string | null; amount: number }[];
}

const CHANNELS: { key: Channel; label: string }[] = [
  { key: "instapay", label: "إنستاباي" },
  { key: "orange_cash", label: "أورانج كاش" },
];
const fmt = (n: number) => n.toLocaleString("ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);
const monthStart = () => `${today().slice(0, 8)}01`;

function Stat({ label, value, hint, tone }: { label: string; value: number; hint?: string; tone?: "ok" | "warn" }) {
  const color = tone === "warn" ? "text-red-700" : tone === "ok" ? "text-emerald-700" : "text-slate-900";
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`font-mono text-lg font-semibold ${color}`}>{fmt(value)}</div>
      {hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
    </div>
  );
}

// مطابقة حساب المحفظة في الدفتر مع تحصيلات البرنامج وكشف المحفظة، وتسجيل تحويل الرصيد للبنك/الخزنة.
export function WalletReconciliationPanel({ companyId, accounts, canManage }: { companyId: string; accounts: ChartAccount[]; canManage: boolean }) {
  const queryClient = useQueryClient();
  const [channel, setChannel] = useState<Channel>("instapay");
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [form, setForm] = useState({ entryDate: today(), amount: "", fee: "", toAccountId: "", reference: "" });
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const report = useQuery({
    queryKey: ["accounting", "wallet-reconciliation", companyId, channel, from, to],
    queryFn: () => apiRequest<WalletReport>(`/accounting/wallet-reconciliation?companyId=${companyId}&channel=${channel}&from=${from}&to=${to}`),
  });
  const data = report.data;

  const destinations = useMemo(
    () =>
      accounts
        .filter((a) => a.isActive && a.isPostable !== false && a.accountType === "ASSET" && a.code.includes(".") && a.id !== data?.account?.id)
        .sort((x, y) => x.code.localeCompare(y.code, "en", { numeric: true })),
    [accounts, data?.account?.id]
  );

  const transfer = useMutation({
    mutationFn: () =>
      apiRequest<{ balanceAfter: number }>("/accounting/wallet-transfers", {
        method: "POST",
        body: {
          companyId,
          channel,
          entryDate: form.entryDate,
          amount: Number(form.amount),
          fee: form.fee ? Number(form.fee) : 0,
          toAccountId: form.toAccountId,
          reference: form.reference || undefined,
        },
      }),
    onSuccess: (res) => {
      setError(null);
      setDone(`اتسجّل التحويل. رصيد المحفظة بعده: ${fmt(res.balanceAfter)}`);
      setForm({ ...form, amount: "", fee: "", reference: "" });
      queryClient.invalidateQueries({ queryKey: ["accounting"] });
    },
    onError: (err) => {
      setDone(null);
      setError(err instanceof ApiError ? err.message : "حصل خطأ غير متوقع");
    },
  });

  const channelLabel = CHANNELS.find((c) => c.key === channel)!.label;
  const amount = Number(form.amount) || 0;
  const fee = Number(form.fee) || 0;

  return (
    <Card className="mb-6">
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>مطابقة المحافظ مع الحسابات</CardTitle>
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex rounded-lg border border-slate-200 p-0.5" role="tablist">
            {CHANNELS.map((c) => (
              <button
                key={c.key}
                type="button"
                role="tab"
                aria-selected={channel === c.key}
                onClick={() => setChannel(c.key)}
                className={`rounded-md px-3 py-1.5 text-sm ${channel === c.key ? "bg-slate-900 text-white" : "text-slate-600"}`}
              >
                {c.label}
              </button>
            ))}
          </div>
          <Field label="من"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="إلى"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        {!data ? (
          <p className="text-sm text-slate-500">{report.isError ? "مقدرناش نجيب المطابقة" : "جاري التحميل..."}</p>
        ) : !data.account ? (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            حساب {channelLabel} مش متربط في دليل الشركة، فتحصيلاته بتترحّل على الكاش. اربطه من «ربط الترحيل التلقائي» الأول.
          </p>
        ) : (
          <>
            <p className="text-sm text-slate-600">
              الحساب: <span className="font-mono">{data.account.code}</span> {data.account.name}
            </p>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              <Stat label="رصيد أول المدة" value={data.ledger.opening} />
              <Stat label="تحصيلات مترحّلة من البيع" value={data.ledger.salesDebits} />
              <Stat label="إضافات تانية" value={data.ledger.otherDebits} />
              <Stat label="تحويلات وسحب" value={data.ledger.credits} />
              <Stat label="رصيد آخر المدة" value={data.ledger.closing} hint="المفروض يساوي رصيد المحفظة الفعلي" />
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Stat label={`تحصيلات ${channelLabel} في البرنامج (${data.system.count} طلب)`} value={data.system.total} />
              <Stat
                label="فرق الترحيل (البرنامج - الدفتر)"
                value={data.postingGap}
                tone={Math.abs(data.postingGap) < 0.01 ? "ok" : "warn"}
                hint={Math.abs(data.postingGap) < 0.01 ? "كل التحصيلات مترحّلة صح" : "فيه تحصيلات مترحّلة على حساب تاني (غالبًا الكاش قبل الربط) أو قيود ناقصة"}
              />
              <Stat
                label={`فرق الكشف (البرنامج - كشف ${channelLabel})`}
                value={data.statementGap}
                tone={Math.abs(data.statementGap) < 0.01 ? "ok" : "warn"}
                hint={`الكشف: ${fmt(data.statement.total)} في ${data.statement.count} سطر`}
              />
            </div>
            <div className="grid grid-cols-1 gap-3 text-sm md:grid-cols-2">
              <p className="rounded-lg bg-slate-50 px-3 py-2">
                تحصيلات مالهاش سطر في الكشف: <b>{data.system.unmatchedCount}</b> بإجمالي <b className="font-mono">{fmt(data.system.unmatchedTotal)}</b>
              </p>
              <p className="rounded-lg bg-slate-50 px-3 py-2">
                سطور كشف مالهاش طلب: <b>{data.statement.unmatchedCount}</b> بإجمالي <b className="font-mono">{fmt(data.statement.unmatchedTotal)}</b>
              </p>
            </div>
            <p className="text-xs text-slate-500">المطابقة سطر بسطر واستيراد الكشف من صفحة «التحكم في المدفوعات».</p>

            {data.transfers.length > 0 && (
              <Table>
                <THead><TR><TH>التاريخ</TH><TH>البيان</TH><TH>المبلغ</TH></TR></THead>
                <TBody>
                  {data.transfers.map((t) => (
                    <TR key={t.id}><TD className="font-mono">{t.date}</TD><TD>{t.description}</TD><TD className="font-mono">{fmt(t.amount)}</TD></TR>
                  ))}
                </TBody>
              </Table>
            )}

            {canManage && (
              <form
                className="space-y-3 rounded-lg border border-slate-200 p-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  transfer.mutate();
                }}
              >
                <div className="text-sm font-medium text-slate-800">تسجيل تحويل من {channelLabel} للبنك أو الخزنة</div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
                  <Field label="التاريخ"><Input type="date" value={form.entryDate} onChange={(e) => setForm({ ...form, entryDate: e.target.value })} required /></Field>
                  <Field label="المبلغ المسحوب من المحفظة"><Input type="number" min="0.01" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required /></Field>
                  <Field label="العمولة"><Input type="number" min="0" step="0.01" value={form.fee} onChange={(e) => setForm({ ...form, fee: e.target.value })} /></Field>
                  <Field label="يروح على حساب">
                    <Select value={form.toAccountId} onChange={(e) => setForm({ ...form, toAccountId: e.target.value })} required data-testid="wallet-transfer-target">
                      <option value="">اختار الحساب</option>
                      {destinations.map((a) => (
                        <option key={a.id} value={a.id}>{a.code} - {a.name}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="مرجع (اختياري)"><Input value={form.reference} maxLength={120} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></Field>
                </div>
                {amount > 0 && (
                  <p className="text-xs text-slate-600">
                    هيدخل الحساب {fmt(Math.max(amount - fee, 0))}{fee > 0 ? ` والعمولة ${fmt(fee)} على مصروف العمولات` : ""}، ورصيد المحفظة يقل {fmt(amount)}.
                  </p>
                )}
                {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{error}</p>}
                {done && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800">{done}</p>}
                <Button type="submit" disabled={transfer.isPending}>سجّل التحويل</Button>
              </form>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}
