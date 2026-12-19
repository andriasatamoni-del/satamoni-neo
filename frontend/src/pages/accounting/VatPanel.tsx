import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest, ApiError } from "../../shared/api/client";
import { withCompany } from "../../shared/company/CompanyContext";
import { useBranchOptions } from "../../shared/auth/useBranchOptions";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Button } from "../../shared/ui/Button";
import { Field, Input, Select } from "../../shared/ui/Field";
import { Badge } from "../../shared/ui/Badge";
import { EmptyState, TBody, TD, TH, THead, TR, Table } from "../../shared/ui/Table";
import type { ChartAccount } from "./ChartOfAccountsTree";

type Kind = "SALE" | "PURCHASE" | "PAYMENT";
interface VatDoc {
  id: string;
  kind: Kind;
  kindLabel: string;
  date: string;
  period: string;
  documentNumber: string | null;
  partyName: string | null;
  branchName: string | null;
  netAmount: number;
  vatAmount: number;
  counterAccount: { code: string; name: string };
  status: "ACTIVE" | "VOIDED";
  voidReason: string | null;
}
interface VatReport {
  previousBalance: number;
  output: { net: number; vat: number; count: number };
  input: { net: number; vat: number; count: number };
  netForPeriod: number;
  payments: number;
  closingBalance: number;
  ledgerBalance: number | null;
  documents: VatDoc[];
  blockers: string[];
}
interface Supplier { id: string; name: string }

const money = (n: number) => new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
const round2 = (n: number) => Math.round(n * 100) / 100;
const today = () => new Date().toISOString().slice(0, 10);
const prevMonth = () => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return d.toISOString().slice(0, 7);
};
const KIND_LABEL: Record<Kind, string> = { SALE: "فاتورة بيع ضريبية", PURCHASE: "فاتورة شراء عليها ضريبة", PAYMENT: "سداد الضريبة" };
const emptyForm = {
  date: today(),
  period: prevMonth(),
  branchId: "",
  documentNumber: "",
  partyName: "",
  supplierId: "",
  amount: "",
  inclusive: true,
  rate: "14",
  vatOverride: "",
  counterAccountId: "",
  purchaseCounter: "supplier" as "supplier" | "account",
  notes: "",
};

/** صافي وضريبة من المبلغ المكتوب: شامل الضريبة أو قبلها */
function compute(amount: number, rate: number, inclusive: boolean) {
  if (!(amount > 0) || !(rate >= 0)) return { net: 0, vat: 0 };
  if (inclusive) {
    const vat = round2((amount * rate) / (100 + rate));
    return { net: round2(amount - vat), vat };
  }
  return { net: round2(amount), vat: round2((amount * rate) / 100) };
}

// ضريبة القيمة المضافة: بتسجّل الفواتير الضريبية بس (مش كل الأوردرات)، وتطلع المستحق كل شهر وتسجّل السداد.
export function VatPanel({ companyId, accounts, canManage }: { companyId: string; accounts: ChartAccount[]; canManage: boolean }) {
  const queryClient = useQueryClient();
  const { branches } = useBranchOptions();
  const [from, setFrom] = useState(prevMonth());
  const [to, setTo] = useState(prevMonth());
  const [kind, setKind] = useState<Kind | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [voiding, setVoiding] = useState<{ id: string; reason: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const reportQuery = useQuery({
    queryKey: ["accounting", "vat-report", companyId, from, to],
    queryFn: () => apiRequest<VatReport>(withCompany(`/accounting/vat/report?from=${from}&to=${to < from ? from : to}`, companyId)),
    enabled: /^\d{4}-\d{2}$/.test(from) && /^\d{4}-\d{2}$/.test(to),
  });
  const suppliersQuery = useQuery({
    queryKey: ["procurement", "suppliers", companyId],
    queryFn: () => apiRequest<Supplier[]>(withCompany("/procurement/suppliers", companyId)),
    enabled: kind === "PURCHASE",
  });

  const postable = useMemo(
    () => accounts.filter((a) => a.isActive && a.isPostable !== false).sort((x, y) => x.code.localeCompare(y.code, "en", { numeric: true })),
    [accounts]
  );
  const revenueAccounts = postable.filter((a) => a.accountType === "REVENUE");
  const cashAccounts = postable.filter((a) => a.accountType === "ASSET" && a.code.startsWith("1.1"));
  const counterAccounts = postable.filter((a) => !a.code.startsWith("2.1.5"));

  const calc = compute(Number(form.amount), Number(form.rate), form.inclusive);
  const vat = form.vatOverride ? Number(form.vatOverride) : calc.vat;
  const net = kind === "PAYMENT" ? 0 : calc.net;

  const register = useMutation({
    mutationFn: () =>
      apiRequest<VatDoc>("/accounting/vat/documents", {
        method: "POST",
        body: {
          companyId,
          kind,
          date: form.date,
          period: kind === "PAYMENT" ? form.period : undefined,
          branchId: form.branchId || undefined,
          documentNumber: form.documentNumber || undefined,
          partyName: form.partyName || undefined,
          supplierId: kind === "PURCHASE" && form.supplierId ? form.supplierId : undefined,
          netAmount: net,
          vatAmount: kind === "PAYMENT" ? Number(form.amount) : vat,
          rate: kind === "PAYMENT" ? undefined : Number(form.rate),
          counterAccountId:
            kind === "PURCHASE" && form.purchaseCounter === "supplier" && form.supplierId ? undefined : form.counterAccountId || undefined,
          notes: form.notes || undefined,
        },
      }),
    onSuccess: (d) => {
      setError(null);
      setDone(`اتسجّل ${d.kindLabel} - ضريبة ${money(d.vatAmount)}`);
      setForm({ ...emptyForm, date: form.date, period: form.period, rate: form.rate });
      queryClient.invalidateQueries({ queryKey: ["accounting"] });
    },
    onError: (err) => {
      setDone(null);
      setError(err instanceof ApiError ? err.message : "حصل خطأ غير متوقع");
    },
  });
  const voidDoc = useMutation({
    mutationFn: (v: { id: string; reason: string }) => apiRequest(`/accounting/vat/documents/${v.id}/void`, { method: "POST", body: { companyId, reason: v.reason } }),
    onSuccess: () => {
      setError(null);
      setDone("المستند اتلغى واتعمل له قيد عكسي");
      setVoiding(null);
      queryClient.invalidateQueries({ queryKey: ["accounting"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "حصل خطأ غير متوقع"),
  });

  const r = reportQuery.data;
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>ضريبة القيمة المضافة</CardTitle>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="من شهر"><Input type="month" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="لحد شهر"><Input type="month" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        <p className="text-xs text-slate-500">
          سجّل هنا الفواتير الضريبية بس (مش كل الأوردرات). فاتورة البيع بتشيل الضريبة من الإيراد لحساب الضريبة، لأن المبيعات متسجلة بالإجمالي. فاتورة الشراء بتسجّل
          الضريبة اللي ليك تخصمها.
        </p>
        {r?.blockers.map((b) => <p key={b} className="rounded bg-amber-50 p-2 text-sm text-amber-800">{b}</p>)}
        {r && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="رصيد سابق" value={r.previousBalance} hint={r.previousBalance < 0 ? "رصيد لينا" : undefined} />
            <Stat label={`ضريبة المبيعات (${r.output.count} فاتورة)`} value={r.output.vat} hint={`على مبيعات ${money(r.output.net)}`} />
            <Stat label={`ضريبة المشتريات (${r.input.count} فاتورة)`} value={r.input.vat} hint={`على مشتريات ${money(r.input.net)}`} />
            <Stat label="صافي الفترة" value={r.netForPeriod} />
            <Stat label="المسدد عن الفترة" value={r.payments} />
            <Stat label={r.closingBalance >= 0 ? "المستحق للضرايب" : "رصيد لينا يترحّل"} value={Math.abs(r.closingBalance)} strong />
            {r.ledgerBalance != null && (
              <Stat
                label="رصيد حساب الضريبة في الدفاتر"
                value={r.ledgerBalance}
                hint={round2(r.ledgerBalance) !== round2(r.closingBalance) ? "مختلف عن المستحق - فيه قيود يدوية على الحساب أو سداد عن شهور تانية" : "مطابق"}
              />
            )}
          </div>
        )}

        {canManage && (
          <div className="flex flex-wrap gap-2">
            {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
              <Button key={k} size="sm" variant={kind === k ? "primary" : "secondary"} onClick={() => { setKind(kind === k ? null : k); setError(null); setDone(null); }}>
                + {KIND_LABEL[k]}
              </Button>
            ))}
          </div>
        )}
        {error && <p className="text-sm text-red-700">{error}</p>}
        {done && <p className="text-sm text-emerald-700">{done}</p>}

        {kind && (
          <div className="grid gap-3 rounded border border-slate-200 p-3 sm:grid-cols-3">
            <Field label="التاريخ"><Input type="date" value={form.date} onChange={(e) => set({ date: e.target.value })} /></Field>
            {kind === "PAYMENT" ? (
              <>
                <Field label="سداد عن شهر"><Input type="month" value={form.period} onChange={(e) => set({ period: e.target.value })} /></Field>
                <Field label="المبلغ المدفوع"><Input inputMode="decimal" value={form.amount} onChange={(e) => set({ amount: e.target.value })} /></Field>
                <Field label="اتدفع من">
                  <Select value={form.counterAccountId} onChange={(e) => set({ counterAccountId: e.target.value })}>
                    <option value="">اختار الخزنة أو البنك</option>
                    {cashAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                  </Select>
                </Field>
                <Field label="رقم الإيصال"><Input value={form.documentNumber} onChange={(e) => set({ documentNumber: e.target.value })} /></Field>
              </>
            ) : (
              <>
                <Field label="رقم الفاتورة"><Input value={form.documentNumber} onChange={(e) => set({ documentNumber: e.target.value })} /></Field>
                {kind === "PURCHASE" ? (
                  <Field label="المورد">
                    <Select value={form.supplierId} onChange={(e) => set({ supplierId: e.target.value })}>
                      <option value="">من غير مورد مسجل</option>
                      {(suppliersQuery.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </Select>
                  </Field>
                ) : (
                  <Field label="العميل"><Input value={form.partyName} placeholder="اسم الشركة أو العميل" onChange={(e) => set({ partyName: e.target.value })} /></Field>
                )}
                <Field label="الفرع">
                  <Select value={form.branchId} onChange={(e) => set({ branchId: e.target.value })}>
                    <option value="">عام</option>
                    {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </Select>
                </Field>
                <Field label="المبلغ"><Input inputMode="decimal" value={form.amount} onChange={(e) => set({ amount: e.target.value, vatOverride: "" })} /></Field>
                <Field label="نوع المبلغ">
                  <Select value={form.inclusive ? "1" : "0"} onChange={(e) => set({ inclusive: e.target.value === "1", vatOverride: "" })}>
                    <option value="1">شامل الضريبة</option>
                    <option value="0">قبل الضريبة</option>
                  </Select>
                </Field>
                <Field label="النسبة %"><Input inputMode="decimal" value={form.rate} onChange={(e) => set({ rate: e.target.value, vatOverride: "" })} /></Field>
                <Field label={`الضريبة (محسوبة ${money(calc.vat)} - تقدر تعدلها)`}>
                  <Input inputMode="decimal" value={form.vatOverride} placeholder={String(calc.vat)} onChange={(e) => set({ vatOverride: e.target.value })} />
                </Field>
                {kind === "SALE" ? (
                  <Field label="تتشال من حساب الإيراد">
                    <Select value={form.counterAccountId} onChange={(e) => set({ counterAccountId: e.target.value })}>
                      <option value="">إيراد المبيعات (من الربط)</option>
                      {revenueAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                    </Select>
                  </Field>
                ) : (
                  <>
                    <Field label="الضريبة دي">
                      <Select value={form.purchaseCounter} onChange={(e) => set({ purchaseCounter: e.target.value as "supplier" | "account" })}>
                        <option value="supplier">فوق الفاتورة - تتضاف على رصيد المورد</option>
                        <option value="account">متسجلة جوه حساب تاني (مصروف/مخزون/خزنة)</option>
                      </Select>
                    </Field>
                    {(form.purchaseCounter === "account" || !form.supplierId) && (
                      <Field label="الحساب اللي هتتشال منه">
                        <Select value={form.counterAccountId} onChange={(e) => set({ counterAccountId: e.target.value })}>
                          <option value="">اختار</option>
                          {counterAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                        </Select>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}
            <div className="flex items-end gap-2 sm:col-span-3">
              {kind !== "PAYMENT" && (
                <p className="text-sm text-slate-600">
                  صافي <span className="font-mono">{money(net)}</span> + ضريبة <span className="font-mono font-semibold">{money(vat)}</span>
                </p>
              )}
              <Button
                className="ms-auto"
                disabled={register.isPending || !(kind === "PAYMENT" ? Number(form.amount) > 0 && form.counterAccountId : vat > 0)}
                onClick={() => register.mutate()}
              >
                {register.isPending ? "جاري التسجيل..." : "سجّل"}
              </Button>
            </div>
          </div>
        )}

        {!r ? (
          <p className="text-sm text-slate-500">{reportQuery.isError ? "مقدرناش نجيب الإقرار" : "جاري التحميل..."}</p>
        ) : r.documents.length === 0 ? (
          <EmptyState>مفيش مستندات ضريبة في الفترة دي</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <THead>
                <TR>
                  <TH>التاريخ</TH>
                  <TH>النوع</TH>
                  <TH>رقم</TH>
                  <TH>الطرف</TH>
                  <TH>الصافي</TH>
                  <TH>الضريبة</TH>
                  <TH>الحساب المقابل</TH>
                  <TH />
                </TR>
              </THead>
              <TBody>
                {r.documents.map((d) => (
                  <TR key={d.id} className={d.status === "VOIDED" ? "opacity-50" : ""}>
                    <TD className="text-xs">{d.date}{d.kind === "PAYMENT" && <span className="block text-slate-500">عن {d.period}</span>}</TD>
                    <TD className="text-xs">{d.kindLabel}{d.status === "VOIDED" && <Badge className="ms-1">ملغي</Badge>}</TD>
                    <TD className="text-xs">{d.documentNumber ?? "-"}</TD>
                    <TD className="text-xs">{d.partyName ?? "-"}{d.branchName && <span className="block text-slate-500">{d.branchName}</span>}</TD>
                    <TD className="font-mono text-xs">{d.kind === "PAYMENT" ? "" : money(d.netAmount)}</TD>
                    <TD className={`font-mono ${d.kind === "SALE" ? "text-red-700" : "text-emerald-700"}`}>{money(d.vatAmount)}</TD>
                    <TD className="text-xs"><span className="font-mono">{d.counterAccount.code}</span> {d.counterAccount.name}</TD>
                    <TD>
                      {canManage && d.status === "ACTIVE" &&
                        (voiding?.id === d.id ? (
                          <div className="flex gap-1">
                            <Input value={voiding.reason} placeholder="السبب" onChange={(e) => setVoiding({ id: d.id, reason: e.target.value })} />
                            <Button size="sm" variant="danger" disabled={!voiding.reason.trim() || voidDoc.isPending} onClick={() => voidDoc.mutate(voiding)}>تأكيد</Button>
                            <Button size="sm" variant="ghost" onClick={() => setVoiding(null)}>لا</Button>
                          </div>
                        ) : (
                          <Button size="sm" variant="ghost" onClick={() => setVoiding({ id: d.id, reason: "" })}>إلغاء</Button>
                        ))}
                      {d.status === "VOIDED" && d.voidReason && <span className="text-xs text-slate-500">{d.voidReason}</span>}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function Stat({ label, value, hint, strong }: { label: string; value: number; hint?: string; strong?: boolean }) {
  return (
    <div className={`rounded border p-2 ${strong ? "border-slate-400 bg-slate-50" : "border-slate-200"}`}>
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`font-mono ${strong ? "text-lg font-bold" : ""}`}>{money(value)}</div>
      {hint && <div className="text-xs text-slate-400">{hint}</div>}
    </div>
  );
}
