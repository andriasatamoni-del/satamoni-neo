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

interface FixedAsset {
  id: string;
  name: string;
  branchName: string | null;
  assetAccount: { id: string; code: string; name: string };
  acquisitionDate: string;
  depreciationStart: string;
  cost: number;
  salvageValue: number;
  usefulLifeMonths: number;
  monthlyDepreciation: number;
  accumulated: number;
  bookValue: number;
  remaining: number;
  lastPeriod: string | null;
  status: "ACTIVE" | "DISPOSED";
  fullyDepreciated: boolean;
  disposedAt: string | null;
  disposalProceeds: number | null;
}
interface DepreciationPreview {
  period: string;
  entryDate: string;
  lines: { assetId: string; name: string; branchName: string | null; months: number; amount: number }[];
  total: number;
  alreadyPosted: { count: number; total: number };
  blockers: string[];
  lastRunPeriod: string | null;
}

const money = (n: number) => new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
const today = () => new Date().toISOString().slice(0, 10);
const errText = (err: unknown) => (err instanceof ApiError ? err.message : "حصل خطأ غير متوقع");
const emptyForm = {
  name: "",
  branchId: "",
  assetAccountId: "",
  acquisitionDate: today(),
  cost: "",
  salvageValue: "",
  usefulLifeMonths: "60",
  mode: "purchase" as "purchase" | "existing",
  paymentAccountId: "",
  openingAccumulated: "",
  depreciationStart: today().slice(0, 7),
  notes: "",
};

// الأصول الثابتة: سجل المعدات والأثاث، إهلاك شهري بالقسط الثابت (قيد لكل فرع)، وبيع أو استبعاد الأصل.
export function FixedAssetsPanel({ companyId, accounts, canManage }: { companyId: string; accounts: ChartAccount[]; canManage: boolean }) {
  const queryClient = useQueryClient();
  const { branches } = useBranchOptions();
  const [period, setPeriod] = useState(today().slice(0, 7));
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [disposing, setDisposing] = useState<{ id: string; date: string; proceeds: string; accountId: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const assetsQuery = useQuery({
    queryKey: ["accounting", "fixed-assets", companyId],
    queryFn: () => apiRequest<FixedAsset[]>(withCompany("/accounting/fixed-assets", companyId)),
  });
  const previewQuery = useQuery({
    queryKey: ["accounting", "depreciation-preview", companyId, period],
    queryFn: () => apiRequest<DepreciationPreview>(withCompany(`/accounting/depreciation/preview?period=${period}`, companyId)),
    enabled: /^\d{4}-\d{2}$/.test(period),
  });

  const postable = useMemo(
    () => accounts.filter((a) => a.isActive && a.isPostable !== false).sort((x, y) => x.code.localeCompare(y.code, "en", { numeric: true })),
    [accounts]
  );
  const assetAccounts = postable.filter((a) => a.accountType === "ASSET" && a.code.startsWith("1.2") && a.code !== "1.2.9");
  const paymentAccounts = postable.filter((a) => ["ASSET", "LIABILITY", "EQUITY"].includes(a.accountType) && !a.code.startsWith("1.2"));
  const receiveAccounts = postable.filter((a) => a.accountType === "ASSET" && !a.code.startsWith("1.2"));

  const succeed = (msg: string) => {
    setError(null);
    setDone(msg);
    queryClient.invalidateQueries({ queryKey: ["accounting"] });
  };
  const fail = (err: unknown) => {
    setDone(null);
    setError(errText(err));
  };

  const register = useMutation({
    mutationFn: () =>
      apiRequest("/accounting/fixed-assets", {
        method: "POST",
        body: {
          companyId,
          name: form.name,
          branchId: form.branchId || undefined,
          assetAccountId: form.assetAccountId,
          acquisitionDate: form.acquisitionDate,
          cost: Number(form.cost),
          salvageValue: form.salvageValue ? Number(form.salvageValue) : 0,
          usefulLifeMonths: Number(form.usefulLifeMonths),
          ...(form.mode === "purchase"
            ? { paymentAccountId: form.paymentAccountId || undefined }
            : { openingAccumulated: form.openingAccumulated ? Number(form.openingAccumulated) : 0, depreciationStart: `${form.depreciationStart}-01` }),
          notes: form.notes || undefined,
        },
      }),
    onSuccess: () => {
      succeed(`اتسجّل الأصل ${form.name}`);
      setForm(emptyForm);
      setShowForm(false);
    },
    onError: fail,
  });
  const run = useMutation({
    mutationFn: () => apiRequest<{ total: number }>("/accounting/depreciation/run", { method: "POST", body: { companyId, period } }),
    onSuccess: (res) => succeed(`اترحّل إهلاك ${period}: ${money(res.total)}`),
    onError: fail,
  });
  const undo = useMutation({
    mutationFn: (p: string) => apiRequest("/accounting/depreciation/undo", { method: "POST", body: { companyId, period: p } }),
    onSuccess: (_r, p) => succeed(`اتلغى إهلاك ${p} واتعمل له قيد عكسي`),
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiRequest(withCompany(`/accounting/fixed-assets/${id}`, companyId), { method: "DELETE" }),
    onSuccess: () => succeed("الأصل اتمسح وقيد شرائه اتعكس"),
    onError: fail,
  });
  const dispose = useMutation({
    mutationFn: () =>
      apiRequest(`/accounting/fixed-assets/${disposing!.id}/dispose`, {
        method: "POST",
        body: { companyId, disposalDate: disposing!.date, proceeds: Number(disposing!.proceeds) || 0, proceedsAccountId: disposing!.accountId || undefined },
      }),
    onSuccess: () => {
      succeed("الأصل اتستبعد واتعمل قيد الاستبعاد");
      setDisposing(null);
    },
    onError: fail,
  });

  const assets = assetsQuery.data ?? [];
  const active = assets.filter((a) => a.status === "ACTIVE");
  const totals = {
    cost: active.reduce((s, a) => s + a.cost, 0),
    accumulated: active.reduce((s, a) => s + a.accumulated, 0),
    book: active.reduce((s, a) => s + a.bookValue, 0),
  };
  const p = previewQuery.data;
  const set = (k: keyof typeof emptyForm) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  return (
    <Card className="mb-6">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle>الأصول الثابتة والإهلاك</CardTitle>
        {canManage && (
          <Button variant="secondary" onClick={() => setShowForm((v) => !v)}>
            {showForm ? "إلغاء" : "تسجيل أصل"}
          </Button>
        )}
      </CardHeader>
      <CardBody className="space-y-5">
        {showForm && canManage && (
          <form
            className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 p-3 md:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              register.mutate();
            }}
          >
            <Field label="اسم الأصل"><Input value={form.name} onChange={set("name")} required placeholder="فرن بيتزا" /></Field>
            <Field label="حساب الأصل">
              <Select value={form.assetAccountId} onChange={set("assetAccountId")} required>
                <option value="">اختار</option>
                {assetAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}
              </Select>
            </Field>
            <Field label="الفرع">
              <Select value={form.branchId} onChange={set("branchId")}>
                <option value="">عام (الإدارة)</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label="تاريخ الشراء"><Input type="date" value={form.acquisitionDate} onChange={set("acquisitionDate")} required /></Field>
            <Field label="التكلفة"><Input type="number" step="0.01" min="0.01" value={form.cost} onChange={set("cost")} required /></Field>
            <Field label="قيمة الخردة (اختياري)"><Input type="number" step="0.01" min="0" value={form.salvageValue} onChange={set("salvageValue")} /></Field>
            <Field label="العمر الإنتاجي بالشهور">
              <Input type="number" min="1" max="600" value={form.usefulLifeMonths} onChange={set("usefulLifeMonths")} required />
            </Field>
            <Field label="طريقة التسجيل">
              <Select value={form.mode} onChange={set("mode")}>
                <option value="purchase">اشتريناه - اعمل قيد الشراء</option>
                <option value="existing">موجود من قبل (في الأرصدة الافتتاحية)</option>
              </Select>
            </Field>
            {form.mode === "purchase" ? (
              <Field label="اتدفع من">
                <Select value={form.paymentAccountId} onChange={set("paymentAccountId")} required>
                  <option value="">اختار (خزنة، بنك، مورد...)</option>
                  {paymentAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}
                </Select>
              </Field>
            ) : (
              <>
                <Field label="إهلاك متراكم قبل البرنامج">
                  <Input type="number" step="0.01" min="0" value={form.openingAccumulated} onChange={set("openingAccumulated")} />
                </Field>
                <Field label="أول شهر إهلاك في البرنامج">
                  <Input type="month" value={form.depreciationStart} onChange={set("depreciationStart")} required />
                </Field>
              </>
            )}
            <Field label="ملاحظات"><Input value={form.notes} onChange={set("notes")} /></Field>
            <div className="flex items-end">
              <Button type="submit" disabled={register.isPending}>حفظ الأصل</Button>
            </div>
            {Number(form.cost) > 0 && Number(form.usefulLifeMonths) > 0 && (
              <p className="text-xs text-slate-500 md:col-span-3">
                القسط الشهري: {money((Number(form.cost) - (Number(form.salvageValue) || 0)) / Number(form.usefulLifeMonths))}
              </p>
            )}
          </form>
        )}

        <div className="space-y-3 rounded-lg border border-slate-200 p-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="إهلاك شهر"><Input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
            {canManage && (
              <Button onClick={() => run.mutate()} disabled={run.isPending || !p || p.blockers.length > 0}>
                ترحيل الإهلاك{p && p.total > 0 ? ` (${money(p.total)})` : ""}
              </Button>
            )}
            {canManage && p?.lastRunPeriod && (
              <Button variant="secondary" onClick={() => undo.mutate(p.lastRunPeriod!)} disabled={undo.isPending}>
                إلغاء إهلاك {p.lastRunPeriod}
              </Button>
            )}
          </div>
          {p && (
            <>
              {p.lines.length > 0 && (
                <ul className="space-y-1 text-sm">
                  {p.lines.map((l) => (
                    <li key={l.assetId} className="flex justify-between gap-3">
                      <span>
                        {l.name}
                        {l.branchName ? ` - ${l.branchName}` : ""}
                        {l.months > 1 ? <span className="text-xs text-amber-700"> ({l.months} شهور متأخرة)</span> : null}
                      </span>
                      <span className="font-mono">{money(l.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {p.lines.length > 0 && <p className="text-xs text-slate-500">القيد هيتسجّل بتاريخ {p.entryDate}: من حـ/ مصروف الإهلاك إلى حـ/ مجمع الإهلاك.</p>}
              {p.blockers.length > 0 && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{p.blockers.join(" - ")}</p>}
            </>
          )}
        </div>

        {done && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{done}</p>}
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{error}</p>}

        {assets.length === 0 ? (
          <EmptyState>{assetsQuery.isLoading ? "جاري التحميل..." : "مفيش أصول متسجلة لسه"}</EmptyState>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>الأصل</TH>
                <TH>الحساب</TH>
                <TH>التكلفة</TH>
                <TH>القسط الشهري</TH>
                <TH>مجمع الإهلاك</TH>
                <TH>القيمة الدفترية</TH>
                <TH>الحالة</TH>
                {canManage && <TH />}
              </TR>
            </THead>
            <TBody>
              {assets.map((a) => (
                <TR key={a.id}>
                  <TD>
                    <div className="font-medium">{a.name}</div>
                    <div className="text-xs text-slate-500">
                      {a.branchName ?? "عام"} - اتشرى {a.acquisitionDate} - {a.usefulLifeMonths} شهر
                      {a.lastPeriod ? ` - آخر إهلاك ${a.lastPeriod}` : ""}
                    </div>
                  </TD>
                  <TD className="text-xs"><span className="font-mono">{a.assetAccount.code}</span> {a.assetAccount.name}</TD>
                  <TD className="font-mono">{money(a.cost)}</TD>
                  <TD className="font-mono">{money(a.monthlyDepreciation)}</TD>
                  <TD className="font-mono">{money(a.accumulated)}</TD>
                  <TD className="font-mono font-semibold">{money(a.bookValue)}</TD>
                  <TD>
                    {a.status === "DISPOSED" ? (
                      <Badge tone="neutral">مستبعد {a.disposedAt}{a.disposalProceeds ? ` (اتباع بـ ${money(a.disposalProceeds)})` : ""}</Badge>
                    ) : a.fullyDepreciated ? (
                      <Badge tone="warning">مهلك بالكامل</Badge>
                    ) : (
                      <Badge tone="success">شغال</Badge>
                    )}
                  </TD>
                  {canManage && (
                    <TD>
                      {a.status === "ACTIVE" && (
                        <div className="flex flex-wrap gap-1">
                          <Button size="sm" variant="secondary" onClick={() => setDisposing({ id: a.id, date: today(), proceeds: "", accountId: "" })}>
                            بيع / استبعاد
                          </Button>
                          {!a.lastPeriod && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={remove.isPending}
                              onClick={() => window.confirm(`مسح ${a.name}؟ قيد الشراء هيتعكس`) && remove.mutate(a.id)}
                            >
                              مسح
                            </Button>
                          )}
                        </div>
                      )}
                      {disposing?.id === a.id && (
                        <div className="mt-2 space-y-2 rounded-lg border border-slate-200 p-2">
                          <Input type="date" value={disposing.date} onChange={(e) => setDisposing({ ...disposing, date: e.target.value })} />
                          <Input type="number" step="0.01" min="0" placeholder="مبلغ البيع (0 لو اتشطب)" value={disposing.proceeds} onChange={(e) => setDisposing({ ...disposing, proceeds: e.target.value })} />
                          {Number(disposing.proceeds) > 0 && (
                            <Select value={disposing.accountId} onChange={(e) => setDisposing({ ...disposing, accountId: e.target.value })}>
                              <option value="">الفلوس دخلت فين؟</option>
                              {receiveAccounts.map((r) => <option key={r.id} value={r.id}>{r.code} - {r.name}</option>)}
                            </Select>
                          )}
                          <p className="text-xs text-slate-500">
                            القيمة الدفترية {money(a.bookValue)} - {(Number(disposing.proceeds) || 0) - a.bookValue >= 0 ? "ربح" : "خسارة"}{" "}
                            {money(Math.abs((Number(disposing.proceeds) || 0) - a.bookValue))}. رحّل إهلاك الشهور اللي قبل البيع الأول.
                          </p>
                          <div className="flex gap-1">
                            <Button size="sm" variant="danger" disabled={dispose.isPending} onClick={() => dispose.mutate()}>تأكيد</Button>
                            <Button size="sm" variant="ghost" onClick={() => setDisposing(null)}>إلغاء</Button>
                          </div>
                        </div>
                      )}
                    </TD>
                  )}
                </TR>
              ))}
              <TR>
                <TD className="font-semibold">إجمالي الأصول الشغالة</TD>
                <TD />
                <TD className="font-mono font-semibold">{money(totals.cost)}</TD>
                <TD />
                <TD className="font-mono font-semibold">{money(totals.accumulated)}</TD>
                <TD className="font-mono font-semibold">{money(totals.book)}</TD>
                <TD />
                {canManage && <TD />}
              </TR>
            </TBody>
          </Table>
        )}
      </CardBody>
    </Card>
  );
}
