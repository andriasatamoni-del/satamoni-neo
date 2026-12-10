import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "../../shared/api/client";
import { withCompany } from "../../shared/company/CompanyContext";
import { useBranchOptions } from "../../shared/auth/useBranchOptions";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Button } from "../../shared/ui/Button";
import { Field, Input, Select } from "../../shared/ui/Field";
import { Badge } from "../../shared/ui/Badge";
import { EmptyState, TBody, TD, TH, THead, TR, Table } from "../../shared/ui/Table";
import type { ChartAccount } from "./ChartOfAccountsTree";
import { AccountSelect, type AccountRef, isPeriod, money, prevMonth, round2, thisMonth, today, useActions, usePostable } from "./monthEndShared";

type Kind = "PREPAID" | "ACCRUED";
interface Schedule {
  id: string;
  kind: Kind;
  kindLabel: string;
  name: string;
  branchName: string | null;
  expenseAccount: AccountRef;
  balanceAccount: AccountRef;
  totalAmount: number;
  startPeriod: string;
  endPeriod: string;
  months: number;
  monthly: number;
  postedMonths: number;
  postedAmount: number;
  remaining: number;
  lastPeriod: string | null;
  status: "ACTIVE" | "DONE" | "SETTLED" | "CANCELLED";
  notes: string | null;
}
interface Preview {
  period: string;
  items: { scheduleId: string; name: string; kindLabel: string; period: string; amount: number }[];
  total: number;
  blockers: string[];
}

const STATUS_LABEL = { ACTIVE: "شغال", DONE: "خلص التوزيع", SETTLED: "اتسدد", CANCELLED: "ملغي" } as const;
const KIND_HELP: Record<Kind, string> = {
  PREPAID: "مصروف مدفوع مقدم (إيجار سنة، تأمين، اشتراك): الدفعة بتتسجل أصل، وكل شهر جزء منها يتحول مصروف.",
  ACCRUED: "مصروف مستحق لسه ماتدفعش (كهربا آخر الشهر، مكافأة سنوية): كل شهر يتحمّل نصيبه كمصروف مستحق، ولما تدفع تسجّل السداد والفرق يروح على المصروف.",
};

// المصروفات المقدمة والمستحقة: توزيع المصروف على الشهور اللي يخصها
export function AmortizationPanel({ companyId, accounts, canManage }: { companyId: string; accounts: ChartAccount[]; canManage: boolean }) {
  const { branches } = useBranchOptions();
  const postable = usePostable(accounts);
  const byCode = (code: string) => postable.find((a) => a.code === code)?.id ?? "";
  const expenseAccounts = postable.filter((a) => ["EXPENSE", "COGS"].includes(a.accountType));
  const assetAccounts = postable.filter((a) => a.accountType === "ASSET");
  const liabilityAccounts = postable.filter((a) => a.accountType === "LIABILITY");
  const cashAccounts = postable.filter((a) => a.accountType === "ASSET" && (a.code.startsWith("1.1.1") || a.code.startsWith("1.1.2")));

  const [period, setPeriod] = useState(prevMonth());
  const [kind, setKind] = useState<Kind | null>(null);
  const [form, setForm] = useState({
    name: "",
    branchId: "",
    expenseAccountId: "",
    balanceAccountId: "",
    totalAmount: "",
    startPeriod: thisMonth(),
    months: "12",
    paid: true,
    paymentAccountId: "",
    paymentDate: today(),
    notes: "",
  });
  const [settling, setSettling] = useState<{ id: string; date: string; amountPaid: string; paymentAccountId: string } | null>(null);
  const [showDone, setShowDone] = useState(false);
  const { action, messages, clear } = useActions();

  const listQuery = useQuery({
    queryKey: ["accounting", "amortization", companyId],
    queryFn: () => apiRequest<Schedule[]>(withCompany("/accounting/amortization", companyId)),
  });
  const previewQuery = useQuery({
    queryKey: ["accounting", "amortization-preview", companyId, period],
    queryFn: () => apiRequest<Preview>(withCompany(`/accounting/amortization/preview?period=${period}`, companyId)),
    enabled: isPeriod(period),
  });
  const p = previewQuery.data;
  const list = (listQuery.data ?? []).filter((s) => showDone || s.status === "ACTIVE" || (s.kind === "ACCRUED" && s.status === "DONE"));

  const create = action(
    () =>
      apiRequest<Schedule>("/accounting/amortization", {
        method: "POST",
        body: {
          companyId,
          kind,
          name: form.name.trim(),
          branchId: form.branchId || undefined,
          expenseAccountId: form.expenseAccountId,
          balanceAccountId: form.balanceAccountId,
          totalAmount: Number(form.totalAmount),
          startPeriod: form.startPeriod,
          months: Number(form.months),
          paymentAccountId: kind === "PREPAID" && form.paid ? form.paymentAccountId : undefined,
          paymentDate: kind === "PREPAID" && form.paid ? form.paymentDate : undefined,
          notes: form.notes || undefined,
        },
      }),
    (s) => {
      setKind(null);
      return `اتسجّل "${s.name}" - ${money(s.monthly)} في الشهر لمدة ${s.months} شهر`;
    }
  );
  const run = action(
    () => apiRequest<{ posted: number; total: number }>("/accounting/amortization/run", { method: "POST", body: { companyId, period } }),
    (res) => `اترحّل ${res.posted} قيد توزيع بإجمالي ${money(res.total)}`
  );
  const simple = (path: string, msg: string) =>
    action((id: string) => apiRequest(`/accounting/amortization/${id}/${path}`, { method: "POST", body: { companyId } }), () => msg);
  const undoLast = simple("undo-last", "آخر شهر اتلغى واتعمل له قيد عكسي");
  const unsettle = simple("unsettle", "السداد اتلغى - المستحق رجع زي ما كان");
  const cancel = simple("cancel", "اتلغى (ولو مفيش شهور اترحّلت اتمسح والدفعة اتعكست)");
  const reactivate = simple("reactivate", "رجع شغال");
  const settle = action(
    () =>
      apiRequest(`/accounting/amortization/${settling!.id}/settle`, {
        method: "POST",
        body: { companyId, date: settling!.date, amountPaid: Number(settling!.amountPaid), paymentAccountId: settling!.paymentAccountId },
      }),
    () => {
      setSettling(null);
      return "السداد اتسجّل";
    }
  );

  const startCreate = (k: Kind) => {
    clear();
    if (kind === k) return setKind(null);
    setKind(k);
    setForm((f) => ({
      ...f,
      balanceAccountId: byCode(k === "PREPAID" ? "1.1.8.1" : "2.1.4"),
      startPeriod: k === "PREPAID" ? thisMonth() : prevMonth(),
      months: k === "PREPAID" ? "12" : "1",
    }));
  };
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const monthly = Number(form.months) > 0 ? round2(Number(form.totalAmount) / Number(form.months)) : 0;
  const canCreate =
    form.name.trim() &&
    form.expenseAccountId &&
    form.balanceAccountId &&
    Number(form.totalAmount) > 0 &&
    isPeriod(form.startPeriod) &&
    Number(form.months) >= 1 &&
    Number(form.months) <= 120 &&
    (kind !== "PREPAID" || !form.paid || form.paymentAccountId);

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>المصروفات المقدمة والمستحقة</CardTitle>
        <Field label="توزيع لحد شهر"><Input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
      </CardHeader>
      <CardBody className="space-y-4">
        {messages}
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={kind === "PREPAID" ? "primary" : "secondary"} onClick={() => startCreate("PREPAID")}>+ مصروف مقدم</Button>
            <Button size="sm" variant={kind === "ACCRUED" ? "primary" : "secondary"} onClick={() => startCreate("ACCRUED")}>+ مصروف مستحق</Button>
          </div>
        )}

        {kind && (
          <div className="grid gap-3 rounded border border-slate-200 p-3 sm:grid-cols-3">
            <p className="text-xs text-slate-500 sm:col-span-3">{KIND_HELP[kind]}</p>
            <Field label="الاسم"><Input value={form.name} placeholder={kind === "PREPAID" ? "إيجار محرم بك 2027" : "مكافأة نهاية السنة"} onChange={(e) => set({ name: e.target.value })} /></Field>
            <Field label="الفرع">
              <Select value={form.branchId} onChange={(e) => set({ branchId: e.target.value })}>
                <option value="">عام</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label="حساب المصروف"><AccountSelect value={form.expenseAccountId} onChange={(v) => set({ expenseAccountId: v })} options={expenseAccounts} /></Field>
            <Field label={kind === "PREPAID" ? "حساب المصروف المقدم (أصل)" : "حساب المصروف المستحق (التزام)"}>
              <AccountSelect value={form.balanceAccountId} onChange={(v) => set({ balanceAccountId: v })} options={kind === "PREPAID" ? assetAccounts : liabilityAccounts} />
            </Field>
            <Field label={kind === "PREPAID" ? "المبلغ المدفوع" : "إجمالي المتوقع"}><Input inputMode="decimal" value={form.totalAmount} onChange={(e) => set({ totalAmount: e.target.value })} /></Field>
            <Field label="أول شهر"><Input type="month" value={form.startPeriod} onChange={(e) => set({ startPeriod: e.target.value })} /></Field>
            <Field label={`عدد الشهور (${money(monthly)} في الشهر)`}><Input inputMode="numeric" value={form.months} onChange={(e) => set({ months: e.target.value })} /></Field>
            {kind === "PREPAID" && (
              <>
                <Field label="الدفعة">
                  <Select value={form.paid ? "1" : "0"} onChange={(e) => set({ paid: e.target.value === "1" })}>
                    <option value="1">سجّل الدفعة دلوقتي</option>
                    <option value="0">متسجلة قبل كده على حساب المقدم</option>
                  </Select>
                </Field>
                {form.paid && (
                  <>
                    <Field label="اتدفعت من"><AccountSelect value={form.paymentAccountId} onChange={(v) => set({ paymentAccountId: v })} options={cashAccounts} placeholder="الخزنة أو البنك" /></Field>
                    <Field label="تاريخ الدفع"><Input type="date" value={form.paymentDate} onChange={(e) => set({ paymentDate: e.target.value })} /></Field>
                  </>
                )}
              </>
            )}
            <Field label="ملاحظات"><Input value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
            <div className="flex items-end sm:col-span-3">
              <Button className="ms-auto" disabled={!canCreate || create.isPending} onClick={() => create.mutate(undefined)}>سجّل</Button>
            </div>
          </div>
        )}

        <div className="rounded border border-slate-200 p-3">
          <h4 className="mb-2 text-sm font-semibold">التوزيع المستحق لحد {period}</h4>
          {p?.blockers.map((b) => <p key={b} className="mb-2 rounded bg-amber-50 p-2 text-sm text-amber-800">{b}</p>)}
          {!p ? (
            <p className="text-sm text-slate-500">جاري التحميل...</p>
          ) : p.items.length === 0 ? (
            <p className="text-sm text-slate-500">مفيش شهور مستحقة للتوزيع</p>
          ) : (
            <>
              <ul className="space-y-1 text-sm">
                {p.items.map((i) => (
                  <li key={`${i.scheduleId}-${i.period}`} className="flex justify-between gap-2">
                    <span>{i.period} - {i.name} <span className="text-xs text-slate-500">({i.kindLabel})</span></span>
                    <span className="font-mono">{money(i.amount)}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-2 flex items-center gap-2">
                <span className="text-sm">الإجمالي <span className="font-mono font-semibold">{money(p.total)}</span></span>
                {canManage && (
                  <Button className="ms-auto" disabled={run.isPending} onClick={() => run.mutate(undefined)}>
                    {run.isPending ? "جاري الترحيل..." : `رحّل ${p.items.length} قيد`}
                  </Button>
                )}
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-between">
          <h4 className="text-sm font-semibold">الجداول</h4>
          <label className="flex items-center gap-1 text-xs text-slate-600">
            <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> اعرض اللي خلص واتلغى
          </label>
        </div>
        {list.length === 0 ? (
          <EmptyState>{listQuery.isLoading ? "جاري التحميل..." : "مفيش"}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <THead>
                <TR>
                  <TH>الاسم</TH>
                  <TH>المصروف / الرصيد</TH>
                  <TH>الإجمالي</TH>
                  <TH>الشهري</TH>
                  <TH>اتوزع</TH>
                  <TH>الرصيد</TH>
                  <TH />
                </TR>
              </THead>
              <TBody>
                {list.map((s) => (
                  <TR key={s.id} className={s.status === "CANCELLED" ? "opacity-50" : ""}>
                    <TD className="text-sm">
                      {s.name}
                      <span className="block text-xs text-slate-500">{s.kindLabel}{s.branchName ? ` - ${s.branchName}` : ""} - {s.startPeriod} ← {s.endPeriod}</span>
                      {s.status !== "ACTIVE" && <Badge>{STATUS_LABEL[s.status]}</Badge>}
                    </TD>
                    <TD className="text-xs">
                      <span className="block"><span className="font-mono">{s.expenseAccount.code}</span> {s.expenseAccount.name}</span>
                      <span className="block text-slate-500"><span className="font-mono">{s.balanceAccount.code}</span> {s.balanceAccount.name}</span>
                    </TD>
                    <TD className="font-mono text-sm">{money(s.totalAmount)}</TD>
                    <TD className="font-mono text-sm">{money(s.monthly)}</TD>
                    <TD className="text-xs">
                      {s.postedMonths}/{s.months} شهر
                      <span className="block font-mono">{money(s.postedAmount)}</span>
                      {s.lastPeriod && <span className="block text-slate-500">آخر شهر {s.lastPeriod}</span>}
                    </TD>
                    <TD className="font-mono text-sm">{money(s.remaining)}</TD>
                    <TD>
                      {canManage && (
                        <div className="flex flex-wrap gap-1">
                          {s.kind === "ACCRUED" && (s.status === "ACTIVE" || s.status === "DONE") && s.postedMonths > 0 && (
                            <Button size="sm" variant="secondary" onClick={() => { clear(); setSettling({ id: s.id, date: today(), amountPaid: String(s.postedAmount), paymentAccountId: "" }); }}>سداد</Button>
                          )}
                          {s.status === "SETTLED" && <Button size="sm" variant="ghost" disabled={unsettle.isPending} onClick={() => unsettle.mutate(s.id)}>إلغاء السداد</Button>}
                          {(s.status === "ACTIVE" || s.status === "DONE") && s.postedMonths > 0 && (
                            <Button size="sm" variant="ghost" disabled={undoLast.isPending} onClick={() => undoLast.mutate(s.id)}>إلغاء آخر شهر</Button>
                          )}
                          {(s.status === "ACTIVE" || s.status === "DONE") && <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => cancel.mutate(s.id)}>{s.postedMonths ? "إيقاف" : "مسح"}</Button>}
                          {s.status === "CANCELLED" && <Button size="sm" variant="ghost" disabled={reactivate.isPending} onClick={() => reactivate.mutate(s.id)}>تشغيل</Button>}
                        </div>
                      )}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        )}

        {settling && (
          <div className="grid gap-3 rounded border border-slate-300 p-3 sm:grid-cols-4">
            <p className="text-xs text-slate-500 sm:col-span-4">
              المستحق المتسجل {money(list.find((x) => x.id === settling.id)?.postedAmount ?? 0)} - لو دفعت أكتر أو أقل، الفرق بيتسجّل على حساب المصروف.
            </p>
            <Field label="تاريخ السداد"><Input type="date" value={settling.date} onChange={(e) => setSettling({ ...settling, date: e.target.value })} /></Field>
            <Field label="المبلغ المدفوع"><Input inputMode="decimal" value={settling.amountPaid} onChange={(e) => setSettling({ ...settling, amountPaid: e.target.value })} /></Field>
            <Field label="اتدفع من"><AccountSelect value={settling.paymentAccountId} onChange={(v) => setSettling({ ...settling, paymentAccountId: v })} options={cashAccounts} placeholder="الخزنة أو البنك" /></Field>
            <div className="flex items-end gap-2">
              <Button disabled={!(Number(settling.amountPaid) > 0) || !settling.paymentAccountId || settle.isPending} onClick={() => settle.mutate(undefined)}>سجّل السداد</Button>
              <Button variant="ghost" onClick={() => setSettling(null)}>رجوع</Button>
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
