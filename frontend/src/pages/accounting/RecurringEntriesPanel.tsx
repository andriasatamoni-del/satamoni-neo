import { useEffect, useState } from "react";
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
import { AccountSelect, type AccountRef, isPeriod, money, prevMonth, useActions, usePostable } from "./monthEndShared";

interface RecurringEntry {
  id: string;
  name: string;
  branchId: string | null;
  branchName: string | null;
  debitAccount: AccountRef;
  creditAccount: AccountRef;
  amount: number;
  variableAmount: boolean;
  dayOfMonth: number;
  startPeriod: string;
  endPeriod: string | null;
  isActive: boolean;
  notes: string | null;
  lastPeriod: string | null;
  runs: number;
}
interface DueItem {
  recurringId: string;
  name: string;
  branchName: string | null;
  debit: string;
  credit: string;
  date: string;
  amount: number;
  variableAmount: boolean;
  status: "POSTED" | "DUE" | "NOT_YET";
  runId: string | null;
  journalEntryId: string | null;
}

const emptyForm = {
  name: "",
  branchId: "",
  debitAccountId: "",
  creditAccountId: "",
  amount: "",
  variableAmount: false,
  dayOfMonth: "1",
  startPeriod: prevMonth(),
  endPeriod: "",
  isActive: true,
  notes: "",
};

// القيود المتكررة: إيجار/كهربا/اشتراكات بتتسجل كل شهر - تعمل القالب مرة وكل شهر تراجع المبالغ وترحّل
export function RecurringEntriesPanel({ companyId, accounts, canManage }: { companyId: string; accounts: ChartAccount[]; canManage: boolean }) {
  const { branches } = useBranchOptions();
  const postable = usePostable(accounts);
  const [period, setPeriod] = useState(prevMonth());
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const { action, messages, clear } = useActions();

  const listQuery = useQuery({
    queryKey: ["accounting", "recurring", companyId],
    queryFn: () => apiRequest<RecurringEntry[]>(withCompany("/accounting/recurring-entries", companyId)),
  });
  const dueQuery = useQuery({
    queryKey: ["accounting", "recurring-due", companyId, period],
    queryFn: () => apiRequest<{ period: string; items: DueItem[] }>(withCompany(`/accounting/recurring-entries/due?period=${period}`, companyId)),
    enabled: isPeriod(period),
  });
  const due = dueQuery.data?.items ?? [];

  useEffect(() => {
    // كل شهر جديد: كل المستحق متعلم، والمبلغ من القالب
    const sel: Record<string, boolean> = {};
    const amt: Record<string, string> = {};
    for (const d of dueQuery.data?.items ?? []) {
      if (d.status === "DUE") sel[d.recurringId] = true;
      amt[d.recurringId] = String(d.amount);
    }
    setSelected(sel);
    setAmounts(amt);
  }, [dueQuery.data]);

  const save = action(
    () =>
      apiRequest<RecurringEntry>(editing === "new" ? "/accounting/recurring-entries" : `/accounting/recurring-entries/${editing}`, {
        method: editing === "new" ? "POST" : "PUT",
        body: {
          companyId,
          name: form.name.trim(),
          branchId: form.branchId || undefined,
          debitAccountId: form.debitAccountId,
          creditAccountId: form.creditAccountId,
          amount: Number(form.amount || 0),
          variableAmount: form.variableAmount,
          dayOfMonth: Number(form.dayOfMonth),
          startPeriod: form.startPeriod,
          endPeriod: form.endPeriod || undefined,
          isActive: form.isActive,
          notes: form.notes || undefined,
        },
      }),
    (r) => {
      setEditing(null);
      return `اتحفظ القالب "${r.name}"`;
    }
  );
  const remove = action(
    (id: string) => apiRequest<{ deleted: boolean }>(withCompany(`/accounting/recurring-entries/${id}`, companyId), { method: "DELETE" }),
    (r) => (r.deleted ? "القالب اتمسح" : "القالب اتوقف (عليه قيود قبل كده فمش هيتمسح)")
  );
  const run = action(
    () =>
      apiRequest<{ posted: number; total: number }>("/accounting/recurring-entries/run", {
        method: "POST",
        body: {
          companyId,
          period,
          items: due
            .filter((d) => d.status === "DUE" && selected[d.recurringId])
            .map((d) => ({ recurringId: d.recurringId, amount: Number(amounts[d.recurringId] ?? d.amount) })),
        },
      }),
    (r) => `اترحّل ${r.posted} قيد بإجمالي ${money(r.total)}`
  );
  const undo = action(
    (runId: string) => apiRequest(`/accounting/recurring-entries/runs/${runId}/undo`, { method: "POST", body: { companyId } }),
    () => "القيد اتلغى واتعمل له قيد عكسي - تقدر ترحّله تاني"
  );

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const startEdit = (e: RecurringEntry | null) => {
    clear();
    if (!e) {
      setForm(emptyForm);
      setEditing("new");
      return;
    }
    setForm({
      name: e.name,
      branchId: e.branchId ?? "",
      debitAccountId: e.debitAccount.id,
      creditAccountId: e.creditAccount.id,
      amount: String(e.amount),
      variableAmount: e.variableAmount,
      dayOfMonth: String(e.dayOfMonth),
      startPeriod: e.startPeriod,
      endPeriod: e.endPeriod ?? "",
      isActive: e.isActive,
      notes: e.notes ?? "",
    });
    setEditing(e.id);
  };
  const toRun = due.filter((d) => d.status === "DUE" && selected[d.recurringId]);
  const toRunValid = toRun.length > 0 && toRun.every((d) => Number(amounts[d.recurringId]) > 0);
  const canSave =
    form.name.trim() &&
    form.debitAccountId &&
    form.creditAccountId &&
    form.debitAccountId !== form.creditAccountId &&
    (form.variableAmount || Number(form.amount) > 0) &&
    isPeriod(form.startPeriod) &&
    Number(form.dayOfMonth) >= 1 &&
    Number(form.dayOfMonth) <= 28;

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>القيود المتكررة</CardTitle>
        <Field label="الشهر"><Input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
      </CardHeader>
      <CardBody className="space-y-4">
        <p className="text-xs text-slate-500">
          إيجار، كهربا، اشتراكات... اعمل القالب مرة واحدة، وكل شهر راجع المبالغ ورحّل. كل قالب بيترحّل مرة واحدة بس في الشهر، والقيد بيتلغى من هنا.
        </p>
        {messages}

        <div>
          <h4 className="mb-2 text-sm font-semibold">مستحق شهر {period}</h4>
          {dueQuery.isLoading ? (
            <p className="text-sm text-slate-500">جاري التحميل...</p>
          ) : due.length === 0 ? (
            <EmptyState>مفيش قوالب شغالة في الشهر ده</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <THead>
                  <TR>
                    <TH />
                    <TH>البند</TH>
                    <TH>التاريخ</TH>
                    <TH>مدين / دائن</TH>
                    <TH>المبلغ</TH>
                    <TH />
                  </TR>
                </THead>
                <TBody>
                  {due.map((d) => (
                    <TR key={d.recurringId}>
                      <TD>
                        {d.status === "DUE" && canManage && (
                          <input
                            type="checkbox"
                            checked={!!selected[d.recurringId]}
                            onChange={(e) => setSelected((s) => ({ ...s, [d.recurringId]: e.target.checked }))}
                          />
                        )}
                      </TD>
                      <TD className="text-sm">
                        {d.name}
                        {d.branchName && <span className="block text-xs text-slate-500">{d.branchName}</span>}
                      </TD>
                      <TD className="text-xs">{d.date}</TD>
                      <TD className="text-xs">
                        <span className="block">{d.debit}</span>
                        <span className="block text-slate-500">{d.credit}</span>
                      </TD>
                      <TD>
                        {d.status === "DUE" && canManage ? (
                          <Input
                            inputMode="decimal"
                            className={d.variableAmount ? "border-amber-400" : ""}
                            value={amounts[d.recurringId] ?? ""}
                            placeholder={d.variableAmount ? "اكتب مبلغ الشهر" : ""}
                            onChange={(e) => setAmounts((a) => ({ ...a, [d.recurringId]: e.target.value }))}
                          />
                        ) : (
                          <span className="font-mono">{money(d.amount)}</span>
                        )}
                      </TD>
                      <TD>
                        {d.status === "POSTED" && (
                          <div className="flex items-center gap-1">
                            <Badge>اترحّل</Badge>
                            {canManage && d.runId && (
                              <Button size="sm" variant="ghost" disabled={undo.isPending} onClick={() => undo.mutate(d.runId!)}>إلغاء</Button>
                            )}
                          </div>
                        )}
                        {d.status === "NOT_YET" && <span className="text-xs text-slate-500">ميعاده لسه ماجاش</span>}
                        {d.status === "DUE" && d.variableAmount && <span className="text-xs text-amber-700">مبلغ متغير</span>}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          )}
          {canManage && due.some((d) => d.status === "DUE") && (
            <div className="mt-2 flex items-center gap-2">
              <span className="text-sm text-slate-600">
                {toRun.length} قيد بإجمالي <span className="font-mono">{money(toRun.reduce((t, d) => t + Number(amounts[d.recurringId] || 0), 0))}</span>
              </span>
              <Button className="ms-auto" disabled={!toRunValid || run.isPending} onClick={() => run.mutate(undefined)}>
                {run.isPending ? "جاري الترحيل..." : "رحّل المختار"}
              </Button>
            </div>
          )}
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <h4 className="text-sm font-semibold">القوالب</h4>
            {canManage && editing === null && <Button size="sm" onClick={() => startEdit(null)}>+ قالب جديد</Button>}
          </div>
          {editing !== null && (
            <div className="mb-3 grid gap-3 rounded border border-slate-200 p-3 sm:grid-cols-3">
              <Field label="الاسم"><Input value={form.name} placeholder="إيجار فرع محرم بك" onChange={(e) => set({ name: e.target.value })} /></Field>
              <Field label="الفرع">
                <Select value={form.branchId} onChange={(e) => set({ branchId: e.target.value })}>
                  <option value="">عام</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </Select>
              </Field>
              <Field label="يوم القيد في الشهر (1-28)"><Input inputMode="numeric" value={form.dayOfMonth} onChange={(e) => set({ dayOfMonth: e.target.value })} /></Field>
              <Field label="مدين (المصروف)"><AccountSelect value={form.debitAccountId} onChange={(v) => set({ debitAccountId: v })} options={postable} /></Field>
              <Field label="دائن (الخزنة/البنك/المستحق)"><AccountSelect value={form.creditAccountId} onChange={(v) => set({ creditAccountId: v })} options={postable} /></Field>
              <Field label={form.variableAmount ? "مبلغ تقريبي (اختياري)" : "المبلغ"}>
                <Input inputMode="decimal" value={form.amount} onChange={(e) => set({ amount: e.target.value })} />
              </Field>
              <Field label="المبلغ">
                <Select value={form.variableAmount ? "1" : "0"} onChange={(e) => set({ variableAmount: e.target.value === "1" })}>
                  <option value="0">ثابت كل شهر</option>
                  <option value="1">متغير (كهربا/مية) - بيتكتب كل شهر</option>
                </Select>
              </Field>
              <Field label="من شهر"><Input type="month" value={form.startPeriod} onChange={(e) => set({ startPeriod: e.target.value })} /></Field>
              <Field label="لحد شهر (فاضي = مفتوح)"><Input type="month" value={form.endPeriod} onChange={(e) => set({ endPeriod: e.target.value })} /></Field>
              <Field label="الحالة">
                <Select value={form.isActive ? "1" : "0"} onChange={(e) => set({ isActive: e.target.value === "1" })}>
                  <option value="1">شغال</option>
                  <option value="0">متوقف</option>
                </Select>
              </Field>
              <Field label="ملاحظات"><Input value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
              <div className="flex items-end gap-2">
                <Button disabled={!canSave || save.isPending} onClick={() => save.mutate(undefined)}>حفظ</Button>
                <Button variant="ghost" onClick={() => setEditing(null)}>رجوع</Button>
              </div>
            </div>
          )}
          {(listQuery.data ?? []).length === 0 ? (
            <EmptyState>مفيش قوالب لسه</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <THead>
                  <TR>
                    <TH>الاسم</TH>
                    <TH>مدين / دائن</TH>
                    <TH>المبلغ</TH>
                    <TH>يوم</TH>
                    <TH>المدة</TH>
                    <TH>آخر شهر</TH>
                    <TH />
                  </TR>
                </THead>
                <TBody>
                  {(listQuery.data ?? []).map((e) => (
                    <TR key={e.id} className={e.isActive ? "" : "opacity-50"}>
                      <TD className="text-sm">
                        {e.name}
                        {!e.isActive && <Badge className="ms-1">متوقف</Badge>}
                        {e.branchName && <span className="block text-xs text-slate-500">{e.branchName}</span>}
                      </TD>
                      <TD className="text-xs">
                        <span className="block"><span className="font-mono">{e.debitAccount.code}</span> {e.debitAccount.name}</span>
                        <span className="block text-slate-500"><span className="font-mono">{e.creditAccount.code}</span> {e.creditAccount.name}</span>
                      </TD>
                      <TD className="font-mono text-sm">{e.variableAmount ? <span className="text-amber-700">متغير</span> : money(e.amount)}</TD>
                      <TD className="text-xs">{e.dayOfMonth}</TD>
                      <TD className="text-xs">{e.startPeriod} ← {e.endPeriod ?? "مفتوح"}</TD>
                      <TD className="text-xs">{e.lastPeriod ?? "-"}{e.runs > 0 && <span className="block text-slate-500">{e.runs} مرة</span>}</TD>
                      <TD>
                        {canManage && (
                          <div className="flex gap-1">
                            <Button size="sm" variant="ghost" onClick={() => startEdit(e)}>تعديل</Button>
                            <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => remove.mutate(e.id)}>
                              {e.runs > 0 ? "إيقاف" : "مسح"}
                            </Button>
                          </div>
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          )}
        </div>
      </CardBody>
    </Card>
  );
}
