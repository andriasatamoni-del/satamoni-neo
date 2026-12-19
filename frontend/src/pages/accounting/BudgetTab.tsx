import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest, ApiError } from "../../shared/api/client";
import { useCompany, withCompany } from "../../shared/company/CompanyContext";
import { useBranchOptions } from "../../shared/auth/useBranchOptions";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Button } from "../../shared/ui/Button";
import { Field, Input, Select } from "../../shared/ui/Field";
import { EmptyState, TBody, TD, TH, THead, TR, Table } from "../../shared/ui/Table";

type BudgetType = "REVENUE" | "COGS" | "EXPENSE";
interface BudgetAccount { accountId: string; code: string; name: string; type: BudgetType; months: number[]; total: number; previousYearActual: number[] }
interface BudgetData { year: number; branchId: string | null; accounts: BudgetAccount[] }
interface VsLine { accountId: string; code: string; name: string; budget: number; actual: number; variance: number; percent: number | null }
interface VsSection { type: BudgetType; label: string; lines: VsLine[]; budget: number; actual: number; variance: number }
interface VsReport { sections: VsSection[]; netProfit: { budget: number; actual: number; variance: number }; hasBudget: boolean }

const money = (n: number) => new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(n);
const tone = (n: number) => (n < 0 ? "text-red-700" : n > 0 ? "text-emerald-700" : "");
const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const TYPE_LABEL: Record<BudgetType, string> = { REVENUE: "الإيرادات", COGS: "تكلفة المبيعات", EXPENSE: "المصروفات" };
const round2 = (n: number) => Math.round(n * 100) / 100;

// الموازنة التقديرية: إدخال المخطط شهر بشهر لكل حساب، ومقارنته بالفعلي من القيود.
export function BudgetTab({ canManage }: { canManage: boolean }) {
  const { companyId, isGroupView } = useCompany();
  const { branches } = useBranchOptions();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [branchId, setBranchId] = useState("");
  const [mode, setMode] = useState<"compare" | "edit">("compare");
  const [fromMonth, setFromMonth] = useState(1);
  const [toMonth, setToMonth] = useState(now.getMonth() + 1);

  if (isGroupView) return <EmptyState>اختار شركة - الموازنة بتتعمل لكل شركة لوحدها</EmptyState>;

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>الموازنة التقديرية</CardTitle>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="السنة"><Input type="number" className="w-24" value={year} onChange={(e) => setYear(Number(e.target.value) || now.getFullYear())} /></Field>
          <Field label="الفرع">
            <Select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">{mode === "edit" ? "موازنة عامة (الشركة)" : "الشركة كلها"}</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          </Field>
          {mode === "compare" && (
            <>
              <Field label="من شهر">
                <Select value={fromMonth} onChange={(e) => setFromMonth(Number(e.target.value))}>
                  {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                </Select>
              </Field>
              <Field label="لحد شهر">
                <Select value={toMonth} onChange={(e) => setToMonth(Number(e.target.value))}>
                  {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                </Select>
              </Field>
            </>
          )}
          <div className="flex gap-1">
            <Button size="sm" variant={mode === "compare" ? "primary" : "secondary"} onClick={() => setMode("compare")}>مقارنة بالفعلي</Button>
            <Button size="sm" variant={mode === "edit" ? "primary" : "secondary"} onClick={() => setMode("edit")}>إدخال الموازنة</Button>
          </div>
        </div>
      </CardHeader>
      <CardBody>
        {mode === "compare" ? (
          <CompareView companyId={companyId!} year={year} branchId={branchId} fromMonth={Math.min(fromMonth, toMonth)} toMonth={Math.max(fromMonth, toMonth)} />
        ) : (
          <EditView companyId={companyId!} year={year} branchId={branchId} canManage={canManage} />
        )}
      </CardBody>
    </Card>
  );
}

function CompareView({ companyId, year, branchId, fromMonth, toMonth }: { companyId: string; year: number; branchId: string; fromMonth: number; toMonth: number }) {
  const query = useQuery({
    queryKey: ["accounting", "reports", "budget-vs-actual", companyId, year, branchId, fromMonth, toMonth],
    queryFn: () =>
      apiRequest<VsReport>(withCompany(`/accounting/reports/budget-vs-actual?year=${year}&fromMonth=${fromMonth}&toMonth=${toMonth}${branchId ? `&branchId=${branchId}` : ""}`, companyId)),
  });
  const data = query.data;
  if (!data) return <p className="text-sm text-slate-500">{query.isError ? "مقدرناش نجيب المقارنة" : "جاري التحميل..."}</p>;
  return (
    <div className="space-y-3">
      {!data.hasBudget && <p className="rounded bg-amber-50 p-2 text-sm text-amber-800">مفيش موازنة متسجلة للسنة دي - ادخلها من «إدخال الموازنة».</p>}
      <div className="overflow-x-auto">
        <Table>
          <THead>
            <TR>
              <TH>الحساب</TH>
              <TH>المخطط</TH>
              <TH>الفعلي</TH>
              <TH>الفرق</TH>
              <TH>نسبة التنفيذ</TH>
            </TR>
          </THead>
          <TBody>
            {data.sections.map((s) => (
              <SectionRows key={s.type} s={s} />
            ))}
            <TR>
              <TD className="font-bold">صافي الربح</TD>
              <TD className="font-mono font-bold">{money(data.netProfit.budget)}</TD>
              <TD className="font-mono font-bold">{money(data.netProfit.actual)}</TD>
              <TD className={`font-mono font-bold ${tone(data.netProfit.variance)}`}>{money(data.netProfit.variance)}</TD>
              <TD />
            </TR>
          </TBody>
        </Table>
      </div>
      <p className="text-xs text-slate-500">
        الفرق الأخضر في صالحك (إيراد أكتر أو مصروف أقل من المخطط)، والأحمر عكسه. من غير فرع: كل الموازنات (العامة والفروع) قصاد فعلي الشركة كلها؛ مع فرع: موازنة الفرع
        قصاد قيوده بس.
      </p>
    </div>
  );
}

function SectionRows({ s }: { s: VsSection }) {
  return (
    <>
      <TR>
        <TD className="bg-slate-50 font-semibold" colSpan={5}>{s.label}</TD>
      </TR>
      {s.lines.map((l) => (
        <TR key={l.accountId}>
          <TD className="ps-6 text-slate-600"><span className="font-mono text-xs">{l.code}</span> {l.name}</TD>
          <TD className="font-mono">{money(l.budget)}</TD>
          <TD className="font-mono">{money(l.actual)}</TD>
          <TD className={`font-mono ${tone(l.variance)}`}>{money(l.variance)}</TD>
          <TD className="font-mono text-xs">{l.percent == null ? "-" : `${l.percent}%`}</TD>
        </TR>
      ))}
      <TR>
        <TD className="font-semibold">إجمالي {s.label}</TD>
        <TD className="font-mono font-semibold">{money(s.budget)}</TD>
        <TD className="font-mono font-semibold">{money(s.actual)}</TD>
        <TD className={`font-mono font-semibold ${tone(s.variance)}`}>{money(s.variance)}</TD>
        <TD />
      </TR>
    </>
  );
}

function EditView({ companyId, year, branchId, canManage }: { companyId: string; year: number; branchId: string; canManage: boolean }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["accounting", "budget", companyId, year, branchId],
    queryFn: () => apiRequest<BudgetData>(withCompany(`/accounting/budget?year=${year}${branchId ? `&branchId=${branchId}` : ""}`, companyId)),
  });
  const [grid, setGrid] = useState<Record<string, number[]>>({});
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [type, setType] = useState<BudgetType>("EXPENSE");
  const [search, setSearch] = useState("");
  const [onlyFilled, setOnlyFilled] = useState(false);
  const [uplift, setUplift] = useState("10");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!query.data) return;
    setGrid(Object.fromEntries(query.data.accounts.map((a) => [a.accountId, [...a.months]])));
    setDirty(new Set());
  }, [query.data]);

  const rows = useMemo(
    () =>
      (query.data?.accounts ?? []).filter(
        (a) =>
          a.type === type &&
          (!search || a.name.includes(search.trim()) || a.code.startsWith(search.trim())) &&
          (!onlyFilled || (grid[a.accountId] ?? []).some((v) => v) || a.previousYearActual.some((v) => v))
      ),
    [query.data, type, search, onlyFilled, grid]
  );

  const setCell = (id: string, m: number, v: number) => {
    setGrid((g) => ({ ...g, [id]: (g[id] ?? Array(12).fill(0)).map((x, i) => (i === m ? v : x)) }));
    setDirty((d) => new Set(d).add(id));
  };
  const setYearTotal = (id: string, total: number) => {
    const each = round2(total / 12);
    const months = Array(12).fill(each);
    months[11] = round2(total - each * 11);
    setGrid((g) => ({ ...g, [id]: months }));
    setDirty((d) => new Set(d).add(id));
  };
  const copyPrevious = () => {
    const f = 1 + (Number(uplift) || 0) / 100;
    const next = { ...grid };
    const changed = new Set(dirty);
    for (const a of rows) {
      if (!a.previousYearActual.some((v) => v)) continue;
      next[a.accountId] = a.previousYearActual.map((v) => Math.max(0, round2(v * f)));
      changed.add(a.accountId);
    }
    setGrid(next);
    setDirty(changed);
  };

  const save = useMutation({
    mutationFn: () =>
      apiRequest<{ saved: number }>("/accounting/budget", {
        method: "PUT",
        body: { companyId, year, branchId: branchId || undefined, lines: [...dirty].map((id) => ({ accountId: id, months: grid[id] })) },
      }),
    onSuccess: () => {
      setMsg({ ok: true, text: `اتحفظت موازنة ${dirty.size} حساب` });
      queryClient.invalidateQueries({ queryKey: ["accounting", "budget"] });
      queryClient.invalidateQueries({ queryKey: ["accounting", "reports", "budget-vs-actual"] });
    },
    onError: (err) => setMsg({ ok: false, text: err instanceof ApiError ? err.message : "حصل خطأ" }),
  });

  if (!query.data) return <p className="text-sm text-slate-500">{query.isError ? "مقدرناش نجيب الموازنة" : "جاري التحميل..."}</p>;
  const typeTotal = round2(rows.reduce((s, a) => s + (grid[a.accountId] ?? []).reduce((x, y) => x + y, 0), 0));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex gap-1">
          {(Object.keys(TYPE_LABEL) as BudgetType[]).map((t) => (
            <Button key={t} size="sm" variant={type === t ? "primary" : "secondary"} onClick={() => setType(t)}>{TYPE_LABEL[t]}</Button>
          ))}
        </div>
        <Field label="بحث"><Input value={search} placeholder="اسم أو كود" onChange={(e) => setSearch(e.target.value)} /></Field>
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" checked={onlyFilled} onChange={(e) => setOnlyFilled(e.target.checked)} /> الحسابات اللي ليها أرقام بس
        </label>
        {canManage && (
          <>
            <Field label="زيادة %"><Input type="number" className="w-20" value={uplift} onChange={(e) => setUplift(e.target.value)} /></Field>
            <Button size="sm" variant="secondary" onClick={copyPrevious}>انسخ فعلي {year - 1} + الزيادة</Button>
            <Button size="sm" disabled={dirty.size === 0 || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? "جاري الحفظ..." : `احفظ (${dirty.size})`}
            </Button>
          </>
        )}
      </div>
      {msg && <p className={`text-sm ${msg.ok ? "text-emerald-700" : "text-red-700"}`}>{msg.text}</p>}
      <div className="overflow-x-auto">
        <Table>
          <THead>
            <TR>
              <TH>الحساب</TH>
              <TH>السنة</TH>
              {MONTHS.map((m) => <TH key={m}>{m}</TH>)}
              <TH>فعلي {year - 1}</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((a) => {
              const months = grid[a.accountId] ?? Array(12).fill(0);
              const total = round2(months.reduce((s, v) => s + v, 0));
              const prev = round2(a.previousYearActual.reduce((s, v) => s + v, 0));
              return (
                <TR key={a.accountId} className={dirty.has(a.accountId) ? "bg-amber-50" : ""}>
                  <TD className="whitespace-nowrap text-xs"><span className="font-mono">{a.code}</span> {a.name}</TD>
                  <TD>
                    <NumCell value={total} disabled={!canManage} onCommit={(v) => setYearTotal(a.accountId, v)} wide />
                  </TD>
                  {months.map((v, i) => (
                    <TD key={i} className="px-1">
                      <NumCell value={v} disabled={!canManage} onCommit={(n) => setCell(a.accountId, i, n)} />
                    </TD>
                  ))}
                  <TD className="font-mono text-xs text-slate-500">{money(prev)}</TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      </div>
      <p className="text-xs text-slate-500">
        إجمالي {TYPE_LABEL[type]} المعروض: <span className="font-mono">{money(typeTotal)}</span>. لو كتبت رقم في عمود «السنة» بيتقسم بالتساوي على الـ12 شهر.
        الموازنة دي {branchId ? "للفرع المختار" : "عامة على مستوى الشركة"}.
      </p>
    </div>
  );
}

function NumCell({ value, onCommit, disabled, wide }: { value: number; onCommit: (v: number) => void; disabled?: boolean; wide?: boolean }) {
  const [text, setText] = useState(value ? String(value) : "");
  useEffect(() => setText(value ? String(value) : ""), [value]);
  return (
    <input
      inputMode="decimal"
      disabled={disabled}
      className={`${wide ? "w-24 font-semibold" : "w-20"} rounded border border-slate-200 px-1 py-0.5 text-end font-mono text-xs disabled:bg-transparent`}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const n = Math.max(0, round2(Number(text.replace(/,/g, "")) || 0));
        if (n !== value) onCommit(n);
        else setText(value ? String(value) : "");
      }}
    />
  );
}
