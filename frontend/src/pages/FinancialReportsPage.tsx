import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "../shared/api/client";
import { useCompany, withCompany, GROUP_VIEW_LABEL } from "../shared/company/CompanyContext";
import { useAuth } from "../shared/auth/AuthContext";
import { PageHeader } from "../shared/ui/PageHeader";
import { Card, CardBody, CardHeader, CardTitle } from "../shared/ui/Card";
import { Field, Input, Select } from "../shared/ui/Field";
import { Tabs, usePermittedTabs } from "../shared/ui/Tabs";
import { EmptyState, TBody, TD, TH, THead, TR, Table } from "../shared/ui/Table";
import { can } from "../shared/auth/roles";
import { PERMISSION } from "../shared/auth/permissions";
import { BranchProfitabilityTab } from "./accounting/BranchProfitabilityTab";
import { CashFlowTab } from "./accounting/CashFlowTab";
import { SupplierAgingTab } from "./accounting/SupplierAgingTab";
import { BudgetTab } from "./accounting/BudgetTab";
import { changeOf, comparisonDate, comparisonRange, mergeByCode, type CompareMode } from "./accounting/statementCompare";

interface Account {
  id: string;
  code: string;
  name: string;
  accountType: string;
  isActive: boolean;
}

interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  accountType: string;
  totalDebit: number;
  totalCredit: number;
  balance: number;
}
interface TrialBalanceResult {
  asOf: string;
  rows: TrialBalanceRow[];
  totalDebit: number;
  totalCredit: number;
}

interface GeneralLedgerLine {
  entryNumber: string | null;
  entryDate: string;
  description: string | null;
  debit: number;
  credit: number;
  runningBalance: number;
}
interface GeneralLedgerResult {
  account: { code: string; name: string; accountType: string };
  from: string;
  to: string;
  openingBalance: number;
  lines: GeneralLedgerLine[];
  closingBalance: number;
}

interface IncomeStatementLine {
  code: string;
  name: string;
  amount: number;
}
interface IncomeStatementResult {
  from: string;
  to: string;
  revenueLines: IncomeStatementLine[];
  revenue: number;
  cogsLines: IncomeStatementLine[];
  cogs: number;
  grossProfit: number;
  expenseLines: IncomeStatementLine[];
  totalExpenses: number;
  netIncome: number;
}

interface FoodCostBucket {
  theoreticalCost: number;
  theoreticalIncomplete: boolean;
  usageAdjustmentCost: number;
  usageAdjustmentIncomplete: boolean;
  actualUsageCost: number;
  variance: number;
  variancePercent: number | null;
}
interface FoodCostItemRow extends FoodCostBucket {
  inventoryItemId: string;
  itemName: string;
}
interface FoodCostReport {
  from: string;
  to: string;
  totals: FoodCostBucket;
  byItem: FoodCostItemRow[];
}

interface BranchHealthRow {
  branchId: string;
  branchName: string;
  ordersCount: number;
  revenue: number;
  avgOrderValue: number;
  foodCostPercent: number | null;
  cashVariance: number;
  shiftsPendingReview: number;
  negativeStockItems: number;
  openComplaints: number;
}
interface BranchHealthReport {
  from: string;
  to: string;
  branches: BranchHealthRow[];
}

const ACCOUNTING_READ = [PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE];
const TABS = [
  { key: "income-statement", label: "قائمة الدخل", perm: ACCOUNTING_READ },
  { key: "trial-balance", label: "ميزان المراجعة", perm: ACCOUNTING_READ },
  { key: "balance-sheet", label: "الميزانية", perm: ACCOUNTING_READ },
  { key: "cash-flow", label: "التدفقات النقدية", perm: ACCOUNTING_READ, companyWideOnly: true },
  { key: "branch-profitability", label: "ربحية الفروع", perm: ACCOUNTING_READ, companyWideOnly: true },
  { key: "supplier-aging", label: "أعمار الموردين", perm: ACCOUNTING_READ, companyWideOnly: true },
  { key: "budget", label: "الموازنة", perm: ACCOUNTING_READ, companyWideOnly: true },
  { key: "general-ledger", label: "دفتر الأستاذ", perm: ACCOUNTING_READ },
  { key: "food-cost", label: "تكلفة الطعام", perm: PERMISSION.REPORTS_VIEW },
  { key: "branch-health", label: "صحة الفروع", perm: PERMISSION.REPORTS_BRANCH_HEALTH, companyWideOnly: true },
];

function CompanyScopeNote() {
  const { current, isGroupView } = useCompany();
  if (isGroupView) {
    return (
      <p className="m-4 mb-0 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
        {GROUP_VIEW_LABEL}: مجموع الشركتين من غير استبعاد المعاملات بين الشركات - مش قوائم مجمّعة.
      </p>
    );
  }
  return current ? <p className="m-4 mb-0 text-sm font-semibold text-slate-600">الشركة: {current.name}</p> : null;
}

function fmt(n: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(n);
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function monthAgoStr(): string {
  const d = new Date();
  d.setDate(d.getDate() - 30);
  return d.toISOString().slice(0, 10);
}

export function FinancialReportsPage() {
  const { user } = useAuth();
  const { tabs, active: tab, setActive: setTab } = usePermittedTabs(TABS);
  const { companyId } = useCompany();
  const accountsQuery = useQuery({
    queryKey: ["accounting", "accounts", companyId],
    queryFn: () => apiRequest<Account[]>(withCompany("/accounting/accounts", companyId)),
    enabled: tab === "general-ledger" && can(user, ...ACCOUNTING_READ),
  });

  return (
    <div>
      <PageHeader title="التقارير المحاسبية" description="قائمة الدخل، ميزان المراجعة، ودفتر الأستاذ - مشتقّة مباشرة من القيود المرحّلة" />
      <Tabs tabs={tabs} active={tab} onChange={setTab} />
      {tab === "income-statement" && <IncomeStatementTab />}
      {tab === "trial-balance" && <TrialBalanceTab />}
      {tab === "balance-sheet" && <BalanceSheetTab />}
      {tab === "cash-flow" && <CashFlowTab />}
      {tab === "branch-profitability" && <BranchProfitabilityTab />}
      {tab === "supplier-aging" && <SupplierAgingTab />}
      {tab === "budget" && <BudgetTab canManage={can(user, PERMISSION.ACCOUNTING_MANAGE)} />}
      {tab === "general-ledger" && <GeneralLedgerTab accounts={accountsQuery.data ?? []} />}
      {tab === "food-cost" && <FoodCostTab />}
      {tab === "branch-health" && <BranchHealthTab />}
    </div>
  );
}

function FoodCostTab() {
  const [from, setFrom] = useState(monthAgoStr());
  const [to, setTo] = useState(todayStr());
  const query = useQuery({
    queryKey: ["reports", "food-cost", from, to],
    queryFn: () => apiRequest<FoodCostReport>(`/reports/food-cost?from=${from}&to=${to}`),
  });

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>تكلفة الطعام - النظري مقابل الفعلي</CardTitle>
        <div className="flex items-end gap-3">
          <Field label="من">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="إلى">
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
      </CardHeader>
      <CardBody>
        {query.isLoading && <p className="text-sm text-slate-400">بيتحمّل...</p>}
        {query.data && (
          <>
            <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg bg-slate-50 px-4 py-3">
                <p className="text-xs text-slate-500">التكلفة النظرية (حسب الوصفة)</p>
                <p className="text-lg font-bold text-slate-900">{fmt(query.data.totals.theoreticalCost)} ج.م</p>
              </div>
              <div className="rounded-lg bg-slate-50 px-4 py-3">
                <p className="text-xs text-slate-500">التكلفة الفعلية (بعد التصحيحات)</p>
                <p className="text-lg font-bold text-slate-900">{fmt(query.data.totals.actualUsageCost)} ج.م</p>
              </div>
              <div className="rounded-lg bg-slate-50 px-4 py-3">
                <p className="text-xs text-slate-500">الفرق (Variance)</p>
                <p className={`text-lg font-bold ${query.data.totals.variance > 0 ? "text-red-700" : "text-emerald-700"}`}>
                  {fmt(query.data.totals.variance)} ج.م
                  {query.data.totals.variancePercent !== null && ` (${fmt(query.data.totals.variancePercent)}%)`}
                </p>
              </div>
            </div>
            {query.data.byItem.length === 0 ? (
              <EmptyState>مفيش حركات استهلاك في الفترة دي</EmptyState>
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>الصنف</TH>
                    <TH>النظري</TH>
                    <TH>الفعلي</TH>
                    <TH>الفرق</TH>
                  </TR>
                </THead>
                <TBody>
                  {query.data.byItem.map((row) => (
                    <TR key={row.inventoryItemId}>
                      <TD>{row.itemName}</TD>
                      <TD>{fmt(row.theoreticalCost)}</TD>
                      <TD>{fmt(row.actualUsageCost)}</TD>
                      <TD className={row.variance > 0 ? "font-semibold text-red-700" : row.variance < 0 ? "font-semibold text-emerald-700" : ""}>
                        {fmt(row.variance)}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}

function CompareModeSelect({ mode, onChange, balance }: { mode: CompareMode; onChange: (m: CompareMode) => void; balance?: boolean }) {
  return (
    <Field label="مقارنة بـ">
      <Select value={mode} onChange={(e) => onChange(e.target.value as CompareMode)}>
        <option value="none">من غير مقارنة</option>
        <option value="prev">{balance ? "آخر الشهر اللي قبله" : "الفترة اللي قبلها"}</option>
        <option value="year">{balance ? "نفس التاريخ السنة اللي فاتت" : "نفس الفترة السنة اللي فاتت"}</option>
        <option value="custom">{balance ? "تاريخ تاني" : "فترة تانية"}</option>
      </Select>
    </Field>
  );
}

function Pct({ value, good }: { value: number | null; good: "up" | "down" }) {
  if (value == null) return <span className="text-slate-400">-</span>;
  const better = good === "up" ? value > 0 : value < 0;
  return <span className={value === 0 ? "text-slate-500" : better ? "text-emerald-700" : "text-red-700"}>{value > 0 ? "+" : ""}{fmt(value)}%</span>;
}

function IncomeStatementTab() {
  const [from, setFrom] = useState(monthAgoStr());
  const [to, setTo] = useState(todayStr());
  const [mode, setMode] = useState<CompareMode>("none");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const { companyId } = useCompany();
  const fetchIs = (f: string, t: string) =>
    apiRequest<IncomeStatementResult>(withCompany(`/accounting/reports/income-statement?from=${f}&to=${t}`, companyId));
  const query = useQuery({
    queryKey: ["accounting", "reports", "income-statement", from, to, companyId],
    queryFn: () => fetchIs(from, to),
  });
  const cmp = mode === "none" ? null : mode === "custom" ? (custom.from && custom.to ? custom : null) : comparisonRange(from, to, mode);
  const cmpQuery = useQuery({
    queryKey: ["accounting", "reports", "income-statement", cmp?.from, cmp?.to, companyId],
    queryFn: () => fetchIs(cmp!.from, cmp!.to),
    enabled: !!cmp,
  });
  const prev = cmp ? cmpQuery.data : undefined;

  return (
    <Card>
      <CompanyScopeNote />
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>قائمة الدخل</CardTitle>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="من">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="إلى">
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <CompareModeSelect mode={mode} onChange={setMode} />
          {mode === "custom" && (
            <>
              <Field label="مقارنة من"><Input type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /></Field>
              <Field label="مقارنة إلى"><Input type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></Field>
            </>
          )}
        </div>
      </CardHeader>
      <CardBody className="space-y-5">
        {query.isLoading && <p className="text-sm text-slate-400">بيتحمّل...</p>}
        {query.data && cmp && (
          prev ? (
            <IncomeComparison current={query.data} previous={prev} />
          ) : (
            <p className="text-sm text-slate-400">بيتحمّل فترة المقارنة {cmp.from} ← {cmp.to}...</p>
          )
        )}
        {query.data && !cmp && (
          <>
            <IncomeSection title="الإيرادات" lines={query.data.revenueLines} total={query.data.revenue} />
            <IncomeSection title="تكلفة المبيعات" lines={query.data.cogsLines} total={query.data.cogs} />
            <div className="flex items-center justify-between rounded-lg bg-slate-50 px-4 py-3">
              <span className="text-sm font-semibold text-slate-700">مجمل الربح</span>
              <span className="text-base font-bold text-slate-900">{fmt(query.data.grossProfit)} ج.م</span>
            </div>
            <IncomeSection title="المصروفات" lines={query.data.expenseLines} total={query.data.totalExpenses} />
            <div className="flex items-center justify-between rounded-lg bg-brand-50 px-4 py-3">
              <span className="text-sm font-bold text-brand-800">صافي الربح</span>
              <span className="text-lg font-extrabold text-brand-800">{fmt(query.data.netIncome)} ج.م</span>
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}

function IncomeComparison({ current, previous }: { current: IncomeStatementResult; previous: IncomeStatementResult }) {
  const section = (title: string, cur: IncomeStatementLine[], prv: IncomeStatementLine[], totals: [number, number], good: "up" | "down") => {
    const rows = mergeByCode(cur, prv, (l) => l.amount);
    const t = changeOf(totals[0], totals[1]);
    return [
      <TR key={`${title}-h`} className="bg-slate-50">
        <TD colSpan={5} className="font-bold">{title}</TD>
      </TR>,
      ...rows.map((r) => (
        <TR key={`${title}-${r.key}`}>
          <TD className="text-sm">{r.code} - {r.name}</TD>
          <TD className="text-left">{fmt(r.current)}</TD>
          <TD className="text-left text-slate-500">{fmt(r.previous)}</TD>
          <TD className="text-left">{fmt(r.change)}</TD>
          <TD className="text-left"><Pct value={r.changePct} good={good} /></TD>
        </TR>
      )),
      <TR key={`${title}-t`}>
        <TD className="font-semibold">إجمالي {title}</TD>
        <TD className="text-left font-semibold">{fmt(totals[0])}</TD>
        <TD className="text-left font-semibold text-slate-500">{fmt(totals[1])}</TD>
        <TD className="text-left font-semibold">{fmt(t.change)}</TD>
        <TD className="text-left"><Pct value={t.changePct} good={good} /></TD>
      </TR>,
    ];
  };
  const total = (label: string, a: number, b: number, strong?: boolean) => {
    const t = changeOf(a, b);
    return (
      <TR className={strong ? "bg-brand-50" : "bg-slate-50"}>
        <TD className="font-bold">{label}</TD>
        <TD className="text-left font-bold">{fmt(a)}</TD>
        <TD className="text-left font-bold text-slate-500">{fmt(b)}</TD>
        <TD className="text-left font-bold">{fmt(t.change)}</TD>
        <TD className="text-left"><Pct value={t.changePct} good="up" /></TD>
      </TR>
    );
  };
  const margin = (r: IncomeStatementResult) => (r.revenue ? `${fmt((r.netIncome / r.revenue) * 100)}%` : "-");
  return (
    <div className="overflow-x-auto">
      <Table>
        <THead>
          <TR>
            <TH>البند</TH>
            <TH className="text-left">{current.from.slice(0, 10)} ← {current.to.slice(0, 10)}</TH>
            <TH className="text-left">{previous.from.slice(0, 10)} ← {previous.to.slice(0, 10)}</TH>
            <TH className="text-left">التغيير</TH>
            <TH className="text-left">%</TH>
          </TR>
        </THead>
        <TBody>
          {section("الإيرادات", current.revenueLines, previous.revenueLines, [current.revenue, previous.revenue], "up")}
          {section("تكلفة المبيعات", current.cogsLines, previous.cogsLines, [current.cogs, previous.cogs], "down")}
          {total("مجمل الربح", current.grossProfit, previous.grossProfit)}
          {section("المصروفات", current.expenseLines, previous.expenseLines, [current.totalExpenses, previous.totalExpenses], "down")}
          {total("صافي الربح", current.netIncome, previous.netIncome, true)}
          <TR>
            <TD className="text-xs text-slate-500">هامش صافي الربح</TD>
            <TD className="text-left text-xs">{margin(current)}</TD>
            <TD className="text-left text-xs text-slate-500">{margin(previous)}</TD>
            <TD colSpan={2} />
          </TR>
        </TBody>
      </Table>
    </div>
  );
}

function IncomeSection({ title, lines, total }: { title: string; lines: IncomeStatementLine[]; total: number }) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-800">{title}</h3>
        <span className="text-sm font-bold text-slate-800">{fmt(total)} ج.م</span>
      </div>
      {lines.length === 0 ? (
        <p className="text-xs text-slate-400">مفيش حركة في الفترة دي</p>
      ) : (
        <ul className="space-y-1">
          {lines.map((l) => (
            <li key={l.code} className="flex items-center justify-between text-sm text-slate-600">
              <span>{l.code} - {l.name}</span>
              <span>{fmt(l.amount)} ج.م</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface BalanceSheetSection { lines: { accountId: string; code: string; name: string; balance: number }[]; total: number }
interface BalanceSheetResult {
  asOf: string;
  assets: BalanceSheetSection;
  liabilities: BalanceSheetSection;
  equity: BalanceSheetSection;
  currentResult: number;
  totalLiabilitiesAndEquity: number;
  difference: number;
}

function BalanceSheetSectionTable({
  title,
  section,
  extra,
  previous,
}: {
  title: string;
  section: BalanceSheetSection;
  extra?: { label: string; value: number; previous?: number };
  previous?: BalanceSheetSection;
}) {
  const rows = previous ? mergeByCode(section.lines, previous.lines, (l) => l.balance) : null;
  const total = section.total + (extra?.value ?? 0);
  const prevTotal = previous ? previous.total + (extra?.previous ?? 0) : 0;
  return (
    <div className="mb-4">
      <h4 className="mb-1 text-sm font-bold text-slate-800">{title}</h4>
      <Table>
        <TBody>
          {rows
            ? rows.map((r) => (
                <TR key={r.key}>
                  <TD className="w-28 font-mono text-xs">{r.code}</TD>
                  <TD>{r.name}</TD>
                  <TD className={`text-left ${r.current < 0 ? "text-red-600" : ""}`}>{fmt(r.current)}</TD>
                  <TD className="text-left text-slate-500">{fmt(r.previous)}</TD>
                  <TD className="text-left text-xs">{fmt(r.change)}</TD>
                </TR>
              ))
            : section.lines.map((l) => (
                <TR key={l.accountId}>
                  <TD className="w-28 font-mono text-xs">{l.code}</TD>
                  <TD>{l.name}</TD>
                  <TD className={`text-left ${l.balance < 0 ? "text-red-600" : ""}`}>{fmt(l.balance)}</TD>
                </TR>
              ))}
          {extra && (
            <TR>
              <TD />
              <TD className="italic">{extra.label}</TD>
              <TD className={`text-left ${extra.value < 0 ? "text-red-600" : ""}`}>{fmt(extra.value)}</TD>
              {previous && <TD className="text-left text-slate-500">{fmt(extra.previous ?? 0)}</TD>}
              {previous && <TD className="text-left text-xs">{fmt(changeOf(extra.value, extra.previous ?? 0).change)}</TD>}
            </TR>
          )}
          <TR>
            <TD />
            <TD className="font-bold">إجمالي {title}</TD>
            <TD className="text-left font-bold">{fmt(total)}</TD>
            {previous && <TD className="text-left font-bold text-slate-500">{fmt(prevTotal)}</TD>}
            {previous && <TD className="text-left text-xs font-bold">{fmt(changeOf(total, prevTotal).change)}</TD>}
          </TR>
        </TBody>
      </Table>
    </div>
  );
}

function BalanceSheetTab() {
  const [asOf, setAsOf] = useState(todayStr());
  const [mode, setMode] = useState<CompareMode>("none");
  const [customDate, setCustomDate] = useState("");
  const { companyId, isGroupView } = useCompany();
  const fetchBs = (d: string) => apiRequest<BalanceSheetResult>(withCompany(`/accounting/reports/balance-sheet?asOf=${d}`, companyId));
  const query = useQuery({
    queryKey: ["accounting", "reports", "balance-sheet", asOf, companyId],
    queryFn: () => fetchBs(asOf),
    enabled: !isGroupView,
  });
  const cmpDate = mode === "none" ? null : mode === "custom" ? customDate || null : comparisonDate(asOf, mode);
  const cmpQuery = useQuery({
    queryKey: ["accounting", "reports", "balance-sheet", cmpDate, companyId],
    queryFn: () => fetchBs(cmpDate!),
    enabled: !isGroupView && !!cmpDate,
  });
  const data = query.data;
  const prev = cmpDate ? cmpQuery.data : undefined;

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>الميزانية (قائمة المركز المالي)</CardTitle>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="في تاريخ">
            <Input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
          </Field>
          <CompareModeSelect mode={mode} onChange={setMode} balance />
          {mode === "custom" && (
            <Field label="مقارنة بتاريخ"><Input type="date" value={customDate} onChange={(e) => setCustomDate(e.target.value)} /></Field>
          )}
        </div>
      </CardHeader>
      <CardBody>
        {isGroupView && <EmptyState>الميزانية بتطلع لكل شركة لوحدها. اختار شركة من فوق.</EmptyState>}
        {query.isLoading && <p className="text-sm text-slate-400">بيتحمّل...</p>}
        {data && cmpDate && !prev && <p className="mb-2 text-sm text-slate-400">بيتحمّل المقارنة بتاريخ {cmpDate}...</p>}
        {data && prev && (
          <p className="mb-2 text-xs text-slate-500">
            الأعمدة: {data.asOf.slice(0, 10)} | {prev.asOf.slice(0, 10)} | التغيير
          </p>
        )}
        {data && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2" data-testid="balance-sheet">
            <div>
              <BalanceSheetSectionTable title="الأصول" section={data.assets} previous={prev?.assets} />
            </div>
            <div>
              <BalanceSheetSectionTable title="الالتزامات" section={data.liabilities} previous={prev?.liabilities} />
              <BalanceSheetSectionTable
                title="حقوق الملكية"
                section={data.equity}
                previous={prev?.equity}
                extra={{ label: "صافي ربح/خسارة الفترة (لسه ماتقفلش)", value: data.currentResult, previous: prev?.currentResult }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-end gap-6 text-sm font-semibold text-slate-700 lg:col-span-2">
              <span>إجمالي الأصول: {fmt(data.assets.total)} ج.م</span>
              <span>الالتزامات + حقوق الملكية: {fmt(data.totalLiabilitiesAndEquity)} ج.م</span>
              <span className={data.difference === 0 ? "text-emerald-700" : "text-red-700"}>
                {data.difference === 0 ? "متزنة ✓" : `فرق ${fmt(data.difference)} - راجع القيود`}
              </span>
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function TrialBalanceTab() {
  const [asOf, setAsOf] = useState(todayStr());
  const { companyId } = useCompany();
  const query = useQuery({
    queryKey: ["accounting", "reports", "trial-balance", asOf, companyId],
    queryFn: () => apiRequest<TrialBalanceResult>(withCompany(`/accounting/reports/trial-balance?asOf=${asOf}`, companyId)),
  });

  return (
    <Card>
      <CompanyScopeNote />
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>ميزان المراجعة</CardTitle>
        <Field label="حتى تاريخ">
          <Input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        </Field>
      </CardHeader>
      <CardBody>
        {query.isLoading && <p className="text-sm text-slate-400">بيتحمّل...</p>}
        {query.data && query.data.rows.length === 0 && <EmptyState>مفيش قيود مرحّلة حتى التاريخ ده</EmptyState>}
        {query.data && query.data.rows.length > 0 && (
          <>
            <Table>
              <THead>
                <TR>
                  <TH>الكود</TH>
                  <TH>الحساب</TH>
                  <TH>النوع</TH>
                  <TH>مدين</TH>
                  <TH>دائن</TH>
                  <TH>الرصيد</TH>
                </TR>
              </THead>
              <TBody>
                {query.data.rows.map((r) => (
                  <TR key={r.accountId}>
                    <TD>{r.code}</TD>
                    <TD>{r.name}</TD>
                    <TD>{r.accountType}</TD>
                    <TD>{fmt(r.totalDebit)}</TD>
                    <TD>{fmt(r.totalCredit)}</TD>
                    <TD className="font-semibold">{fmt(r.balance)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <div className="mt-3 flex items-center justify-end gap-6 text-sm font-semibold text-slate-700">
              <span>إجمالي المدين: {fmt(query.data.totalDebit)} ج.م</span>
              <span>إجمالي الدائن: {fmt(query.data.totalCredit)} ج.م</span>
              <span className={query.data.totalDebit === query.data.totalCredit ? "text-emerald-700" : "text-red-700"}>
                {query.data.totalDebit === query.data.totalCredit ? "متزن ✓" : "غير متزن!"}
              </span>
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}

function GeneralLedgerTab({ accounts }: { accounts: Account[] }) {
  const [accountId, setAccountId] = useState("");
  const [from, setFrom] = useState(monthAgoStr());
  const [to, setTo] = useState(todayStr());
  const query = useQuery({
    queryKey: ["accounting", "reports", "general-ledger", accountId, from, to],
    queryFn: () => apiRequest<GeneralLedgerResult>(`/accounting/reports/general-ledger?accountId=${accountId}&from=${from}&to=${to}`),
    enabled: !!accountId,
  });

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>دفتر الأستاذ</CardTitle>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="الحساب">
            <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">اختار حساب</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} - {a.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="من">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="إلى">
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
      </CardHeader>
      <CardBody>
        {!accountId && <EmptyState>اختار حساب عشان تشوف كشف حركته</EmptyState>}
        {query.isLoading && <p className="text-sm text-slate-400">بيتحمّل...</p>}
        {query.data && (
          <>
            <p className="mb-3 text-sm font-semibold text-slate-700">
              رصيد أول المدة: {fmt(query.data.openingBalance)} ج.م
            </p>
            {query.data.lines.length === 0 ? (
              <EmptyState>مفيش حركة في الفترة دي</EmptyState>
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>التاريخ</TH>
                    <TH>رقم القيد</TH>
                    <TH>البيان</TH>
                    <TH>مدين</TH>
                    <TH>دائن</TH>
                    <TH>الرصيد الجاري</TH>
                  </TR>
                </THead>
                <TBody>
                  {query.data.lines.map((l, i) => (
                    <TR key={i}>
                      <TD>{l.entryDate}</TD>
                      <TD>{l.entryNumber ?? "-"}</TD>
                      <TD>{l.description ?? "-"}</TD>
                      <TD>{l.debit > 0 ? fmt(l.debit) : "-"}</TD>
                      <TD>{l.credit > 0 ? fmt(l.credit) : "-"}</TD>
                      <TD className="font-semibold">{fmt(l.runningBalance)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
            <p className="mt-3 text-sm font-semibold text-slate-700">
              رصيد آخر المدة: {fmt(query.data.closingBalance)} ج.م
            </p>
          </>
        )}
      </CardBody>
    </Card>
  );
}

function BranchHealthTab() {
  const [from, setFrom] = useState(monthAgoStr());
  const [to, setTo] = useState(todayStr());
  const query = useQuery({
    queryKey: ["reports", "branch-health", from, to],
    queryFn: () => apiRequest<BranchHealthReport>(`/reports/branch-health?from=${from}&to=${to}`),
  });

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>صحة الفروع - مقارنة شاملة</CardTitle>
        <div className="flex items-end gap-3">
          <Field label="من">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="إلى">
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
      </CardHeader>
      <CardBody>
        {query.isLoading && <p className="text-sm text-slate-400">بيتحمّل...</p>}
        {query.data && query.data.branches.length === 0 && <EmptyState>مفيش فروع مسجّلة</EmptyState>}
        {query.data && query.data.branches.length > 0 && (
          <Table>
            <THead>
              <TR>
                <TH>الفرع</TH>
                <TH>عدد الطلبات</TH>
                <TH>الإيراد</TH>
                <TH>متوسط الطلب</TH>
                <TH>تكلفة الطعام%</TH>
                <TH>فرق الكاش</TH>
                <TH>شيفتات محتاجة مراجعة</TH>
                <TH>مخزون سالب</TH>
                <TH>شكاوى فاضلة</TH>
              </TR>
            </THead>
            <TBody>
              {query.data.branches.map((b) => (
                <TR key={b.branchId}>
                  <TD className="font-semibold">{b.branchName}</TD>
                  <TD>{b.ordersCount}</TD>
                  <TD>{fmt(b.revenue)}</TD>
                  <TD>{fmt(b.avgOrderValue)}</TD>
                  <TD>{b.foodCostPercent !== null ? `${fmt(b.foodCostPercent)}%` : "-"}</TD>
                  <TD className={b.cashVariance < 0 ? "font-semibold text-red-700" : b.cashVariance > 0 ? "font-semibold text-emerald-700" : ""}>
                    {fmt(b.cashVariance)}
                  </TD>
                  <TD className={b.shiftsPendingReview > 0 ? "font-semibold text-amber-700" : ""}>{b.shiftsPendingReview}</TD>
                  <TD className={b.negativeStockItems > 0 ? "font-semibold text-red-700" : ""}>{b.negativeStockItems}</TD>
                  <TD className={b.openComplaints > 0 ? "font-semibold text-amber-700" : ""}>{b.openComplaints}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </CardBody>
    </Card>
  );
}
