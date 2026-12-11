import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "../../shared/api/client";
import { withCompany } from "../../shared/company/CompanyContext";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Button } from "../../shared/ui/Button";
import { Field, Input, Select } from "../../shared/ui/Field";
import { useBranchOptions } from "../../shared/auth/useBranchOptions";
import { Badge } from "../../shared/ui/Badge";
import { EmptyState, TBody, TD, TH, THead, TR, Table } from "../../shared/ui/Table";
import { money, today, useActions } from "./monthEndShared";

interface CostCenter { id: string; code: string; name: string; isActive: boolean; notes: string | null; branchId: string | null; branchName: string | null; linesCount: number }
interface ReportRow {
  costCenterId: string | null;
  code: string | null;
  name: string;
  revenue: number;
  cogs: number;
  expenses: number;
  net: number;
  accounts: { accountId: string; code: string; name: string; accountType: string; amount: number }[];
}

const monthStart = () => `${today().slice(0, 7)}-01`;
const emptyForm = { id: null as string | null, code: "", name: "", isActive: true, notes: "", branchId: "" };

// مراكز التكلفة: تعريف المراكز + تقرير ربحية كل مركز في فترة.
export function CostCentersPanel({ companyId, canManage }: { companyId: string; canManage: boolean }) {
  const { action, messages, clear } = useActions();
  const [form, setForm] = useState<typeof emptyForm | null>(null);
  const [range, setRange] = useState({ from: monthStart(), to: today() });
  const [openRow, setOpenRow] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ["accounting", "cost-centers", companyId],
    queryFn: () => apiRequest<CostCenter[]>(withCompany("/accounting/cost-centers", companyId)),
  });
  const reportQuery = useQuery({
    queryKey: ["accounting", "cost-center-report", companyId, range.from, range.to],
    queryFn: () => apiRequest<{ rows: ReportRow[] }>(withCompany(`/accounting/reports/cost-centers?from=${range.from}&to=${range.to}`, companyId)),
    enabled: !!range.from && !!range.to && range.from <= range.to,
  });
  const { branches: allBranches } = useBranchOptions<{ id: string; name: string; companyId?: string }>(canManage);
  const branches = allBranches.filter((b) => !b.companyId || b.companyId === companyId);
  const centers = listQuery.data ?? [];
  const rows = reportQuery.data?.rows ?? [];

  const save = action(
    () =>
      apiRequest<CostCenter>(form!.id ? `/accounting/cost-centers/${form!.id}` : "/accounting/cost-centers", {
        method: form!.id ? "PUT" : "POST",
        body: { companyId, code: form!.code.trim(), name: form!.name.trim(), isActive: form!.isActive, notes: form!.notes || undefined, branchId: form!.branchId || null },
      }),
    (c) => {
      setForm(null);
      return `اتحفظ مركز "${c.name}"`;
    }
  );
  const fromBranches = action(
    () => apiRequest<{ created: number }>("/accounting/cost-centers/from-branches", { method: "POST", body: { companyId } }),
    (r) => (r.created ? `اتعمل ${r.created} مركز للفروع` : "كل الفروع ليها مراكز بالفعل")
  );

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>مراكز التكلفة</CardTitle>
        {canManage && !form && (
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" disabled={fromBranches.isPending} onClick={() => { clear(); fromBranches.mutate(undefined); }}>
              اعمل مركز لكل فرع
            </Button>
            <Button size="sm" onClick={() => { clear(); setForm({ ...emptyForm }); }}>
              + مركز تكلفة
            </Button>
          </div>
        )}
      </CardHeader>
      <CardBody className="space-y-4">
        <p className="text-xs text-slate-500">
          المركز علامة على سطر القيد (فرع، مطبخ مركزي، توصيل، حفلات...). اختاره في القيد اليدوي أو في فواتير عملاء الآجل، والتقرير تحت بيطلع إيراد ومصروف وصافي كل مركز. لو المركز مربوط بفرع، كل قيود الفرع (المبيعات والمصروفات والمشتريات والمرتبات، القديم والجديد) بتتحسب عليه تلقائي إلا السطر اللي عليه مركز تاني صريح. الباقي بيظهر في «غير موزّع».
        </p>
        {messages}

        {form && (
          <form
            className="grid grid-cols-1 gap-3 rounded border border-slate-200 p-3 sm:grid-cols-5"
            onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}
          >
            <Field label="الكود"><Input required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></Field>
            <Field label="الاسم"><Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="الفرع (اختياري)">
              <Select value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })}>
                <option value="">— مش مربوط بفرع —</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </Select>
            </Field>
            <Field label="ملاحظات"><Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> فعّال
            </label>
            <div className="flex gap-2 sm:col-span-5">
              <Button type="submit" size="sm" disabled={save.isPending}>حفظ</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setForm(null)}>رجوع</Button>
            </div>
          </form>
        )}

        {centers.length === 0 ? (
          <EmptyState>مفيش مراكز تكلفة لسه</EmptyState>
        ) : (
          <Table>
            <THead>
              <TR><TH>الكود</TH><TH>الاسم</TH><TH>الفرع</TH><TH>سطور القيود</TH><TH>الحالة</TH>{canManage && <TH />}</TR>
            </THead>
            <TBody>
              {centers.map((c) => (
                <TR key={c.id}>
                  <TD className="font-mono">{c.code}</TD>
                  <TD>{c.name}</TD>
                  <TD>{c.branchName ?? "—"}</TD>
                  <TD>{c.linesCount}</TD>
                  <TD>{c.isActive ? <Badge tone="success">فعّال</Badge> : <Badge>موقوف</Badge>}</TD>
                  {canManage && (
                    <TD>
                      <Button size="sm" variant="ghost" onClick={() => { clear(); setForm({ id: c.id, code: c.code, name: c.name, isActive: c.isActive, notes: c.notes ?? "", branchId: c.branchId ?? "" }); }}>
                        تعديل
                      </Button>
                    </TD>
                  )}
                </TR>
              ))}
            </TBody>
          </Table>
        )}

        <div className="flex flex-wrap items-end gap-3 border-t border-slate-200 pt-4">
          <span className="font-semibold">ربحية مراكز التكلفة</span>
          <Field label="من"><Input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
          <Field label="إلى"><Input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
        </div>
        {rows.length === 0 ? (
          <EmptyState>مفيش حركة في الفترة دي</EmptyState>
        ) : (
          <Table>
            <THead>
              <TR><TH>المركز</TH><TH>الإيرادات</TH><TH>تكلفة المبيعات</TH><TH>المصروفات</TH><TH>الصافي</TH></TR>
            </THead>
            <TBody>
              {rows.map((r) => {
                const key = r.costCenterId ?? "none";
                return (
                  <Fragment key={key}>
                    <TR className="cursor-pointer" onClick={() => setOpenRow(openRow === key ? null : key)}>
                      <TD>{r.code ? `${r.code} - ` : ""}{r.name}</TD>
                      <TD className="font-mono">{money(r.revenue)}</TD>
                      <TD className="font-mono">{money(r.cogs)}</TD>
                      <TD className="font-mono">{money(r.expenses)}</TD>
                      <TD className={`font-mono font-semibold ${r.net < 0 ? "text-red-700" : "text-emerald-700"}`}>{money(r.net)}</TD>
                    </TR>
                    {openRow === key &&
                      r.accounts.map((a) => (
                        <TR key={`${key}-${a.accountId}`} className="bg-slate-50 text-xs">
                          <TD className="ps-6">{a.code} {a.name}</TD>
                          <TD colSpan={4} className="font-mono">{money(a.amount)}</TD>
                        </TR>
                      ))}
                  </Fragment>
                );
              })}
            </TBody>
          </Table>
        )}
      </CardBody>
    </Card>
  );
}
