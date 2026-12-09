import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "../../shared/api/client";
import { useCompany, withCompany } from "../../shared/company/CompanyContext";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Field, Input, Select } from "../../shared/ui/Field";
import { EmptyState, TBody, TD, TH, THead, TR, Table } from "../../shared/ui/Table";

interface ProfitColumn {
  branchId: string | null;
  branchName: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  grossMarginPct: number | null;
  expenses: number;
  contribution: number;
  allocatedOverhead: number;
  netProfit: number;
  netMarginPct: number | null;
}
interface ProfitLine { accountId: string; code: string; name: string; section: "revenue" | "cogs" | "expense"; amounts: number[]; total: number }
interface BranchProfitability { allocation: "revenue" | "none"; columns: ProfitColumn[]; total: ProfitColumn; lines: ProfitLine[] }

const money = (n: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n);
const percent = (n: number | null) => (n === null ? "-" : `${n.toFixed(1)}%`);
const tone = (n: number) => (n < 0 ? "text-red-700" : "");
const SECTIONS: { key: ProfitLine["section"]; label: string }[] = [
  { key: "revenue", label: "الإيرادات" },
  { key: "cogs", label: "تكلفة المبيعات" },
  { key: "expense", label: "المصروفات" },
];

function monthStart(): string {
  return `${new Date().toISOString().slice(0, 8)}01`;
}

// ربحية كل فرع جنب بعض: الإيراد، التكلفة، مجمل الربح، مصروفات الفرع، مساهمته، وصافيه بعد نصيبه من المصروفات العامة.
export function BranchProfitabilityTab() {
  const { companyId, isGroupView } = useCompany();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [allocation, setAllocation] = useState<"revenue" | "none">("revenue");
  const [details, setDetails] = useState(false);

  const query = useQuery({
    queryKey: ["accounting", "reports", "branch-profitability", from, to, allocation, companyId],
    queryFn: () =>
      apiRequest<BranchProfitability>(withCompany(`/accounting/reports/branch-profitability?from=${from}&to=${to}&allocation=${allocation}`, companyId)),
    enabled: !isGroupView,
  });
  const data = query.data;
  const cols = data ? [...data.columns, data.total] : [];
  const allocated = data?.allocation === "revenue" && data.columns.some((c) => c.allocatedOverhead !== 0);

  const metric = (label: string, pick: (c: ProfitColumn) => string | number, opts: { bold?: boolean; signed?: (c: ProfitColumn) => number } = {}) => (
    <TR>
      <TD className={opts.bold ? "font-semibold" : "text-slate-600"}>{label}</TD>
      {cols.map((c, i) => (
        <TD key={i} className={`font-mono ${opts.bold ? "font-semibold" : ""} ${opts.signed ? tone(opts.signed(c)) : ""} ${i === cols.length - 1 ? "bg-slate-50" : ""}`}>
          {pick(c)}
        </TD>
      ))}
    </TR>
  );

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>ربحية الفروع</CardTitle>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="من"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="إلى"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="المصروفات العامة">
            <Select value={allocation} onChange={(e) => setAllocation(e.target.value as "revenue" | "none")}>
              <option value="revenue">توزّع على الفروع بنسبة الإيراد</option>
              <option value="none">تفضل في عمود لوحدها</option>
            </Select>
          </Field>
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        {isGroupView && <EmptyState>ربحية الفروع بتطلع لكل شركة لوحدها. اختار شركة من فوق.</EmptyState>}
        {query.isLoading && <p className="text-sm text-slate-400">بيتحمّل...</p>}
        {data && data.lines.length === 0 && <EmptyState>مفيش قيود إيرادات أو مصروفات مرحّلة في الفترة دي</EmptyState>}
        {data && data.lines.length > 0 && (
          <>
            <div className="overflow-x-auto" data-testid="branch-profitability">
              <Table>
                <THead>
                  <TR>
                    <TH>البند</TH>
                    {cols.map((c, i) => <TH key={i}>{c.branchName}</TH>)}
                  </TR>
                </THead>
                <TBody>
                  {metric("الإيرادات (صافي الخصومات)", (c) => money(c.revenue))}
                  {metric("تكلفة المبيعات", (c) => money(c.cogs))}
                  {metric("مجمل الربح", (c) => money(c.grossProfit), { bold: true, signed: (c) => c.grossProfit })}
                  {metric("هامش مجمل الربح", (c) => percent(c.grossMarginPct))}
                  {metric("مصروفات الفرع المباشرة", (c) => money(c.expenses))}
                  {metric("مساهمة الفرع", (c) => money(c.contribution), { bold: true, signed: (c) => c.contribution })}
                  {allocated && metric("نصيبه من المصروفات العامة", (c) => (c.branchName === "الإجمالي" ? "" : money(c.allocatedOverhead)))}
                  {metric("صافي الربح", (c) => money(c.netProfit), { bold: true, signed: (c) => c.netProfit })}
                  {metric("هامش صافي الربح", (c) => percent(c.netMarginPct))}
                </TBody>
              </Table>
            </div>
            <p className="text-xs text-slate-500">
              الأرقام من القيود المرحّلة. «عام (من غير فرع)» هي القيود اللي ماتسجّلتش على فرع زي الإدارة والرواتب المجمّعة
              {allocated ? "، ومتوزعة على الفروع بنسبة إيراد كل فرع." : "."}
            </p>
            <button type="button" className="text-sm font-medium text-slate-700 underline" onClick={() => setDetails(!details)}>
              {details ? "اخفي تفاصيل الحسابات" : "اعرض تفاصيل الحسابات"}
            </button>
            {details && (
              <div className="overflow-x-auto">
                <Table>
                  <THead>
                    <TR>
                      <TH>الحساب</TH>
                      {data.columns.map((c, i) => <TH key={i}>{c.branchName}</TH>)}
                      <TH>الإجمالي</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {SECTIONS.map((s) => {
                      const rows = data.lines.filter((l) => l.section === s.key);
                      if (rows.length === 0) return null;
                      return [
                        <TR key={s.key}><TD className="bg-slate-50 font-semibold" colSpan={data.columns.length + 2}>{s.label}</TD></TR>,
                        ...rows.map((l) => (
                          <TR key={l.accountId}>
                            <TD><span className="font-mono text-xs">{l.code}</span> {l.name}</TD>
                            {l.amounts.map((a, i) => <TD key={i} className={`font-mono ${tone(a)}`}>{a ? money(a) : "-"}</TD>)}
                            <TD className="bg-slate-50 font-mono">{money(l.total)}</TD>
                          </TR>
                        )),
                      ];
                    })}
                  </TBody>
                </Table>
              </div>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}
