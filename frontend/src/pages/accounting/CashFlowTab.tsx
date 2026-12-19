import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "../../shared/api/client";
import { useCompany, withCompany } from "../../shared/company/CompanyContext";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Field, Input } from "../../shared/ui/Field";
import { EmptyState, TBody, TD, TH, THead, TR, Table } from "../../shared/ui/Table";

interface CashFlowLine { accountId: string; code: string; name: string; inflow: number; outflow: number; net: number }
interface CashFlowSection { key: string; label: string; lines: CashFlowLine[]; inflow: number; outflow: number; net: number }
interface CashFlowStatement {
  cashAccounts: { id: string; code: string; name: string; opening: number; closing: number }[];
  opening: number;
  closing: number;
  netChange: number;
  sections: CashFlowSection[];
  unclassified: number;
  roundingDifference: number;
}

const money = (n: number) => new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
const tone = (n: number) => (n < 0 ? "text-red-700" : n > 0 ? "text-emerald-700" : "");

function monthStart(): string {
  return `${new Date().toISOString().slice(0, 8)}01`;
}

// قائمة التدفقات النقدية (الطريقة المباشرة): الفلوس دخلت منين وخرجت فين، مقسمة تشغيلي/استثماري/تمويلي.
export function CashFlowTab() {
  const { companyId, isGroupView } = useCompany();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [showAccounts, setShowAccounts] = useState(false);

  const query = useQuery({
    queryKey: ["accounting", "reports", "cash-flow", from, to, companyId],
    queryFn: () => apiRequest<CashFlowStatement>(withCompany(`/accounting/reports/cash-flow?from=${from}&to=${to}`, companyId)),
    enabled: !isGroupView,
  });
  const data = query.data;

  if (isGroupView) return <EmptyState>اختار شركة - قائمة التدفقات النقدية بتتعمل لكل شركة لوحدها</EmptyState>;

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>قائمة التدفقات النقدية</CardTitle>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="من"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="إلى"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        {!data ? (
          <p className="text-sm text-slate-500">{query.isError ? "مقدرناش نجيب القائمة" : "جاري التحميل..."}</p>
        ) : (
          <>
            <Table>
              <THead>
                <TR>
                  <TH>البند</TH>
                  <TH>داخل</TH>
                  <TH>خارج</TH>
                  <TH>الصافي</TH>
                </TR>
              </THead>
              <TBody>
                <TR>
                  <TD className="font-semibold">رصيد النقدية أول المدة</TD>
                  <TD />
                  <TD />
                  <TD className="font-mono font-semibold">{money(data.opening)}</TD>
                </TR>
                {data.sections.map((s) => (
                  <SectionRows key={s.key} section={s} />
                ))}
                {data.unclassified !== 0 && (
                  <TR>
                    <TD className="text-slate-600">حركة نقدية من غير طرف مقابل واضح</TD>
                    <TD />
                    <TD />
                    <TD className={`font-mono ${tone(data.unclassified)}`}>{money(data.unclassified)}</TD>
                  </TR>
                )}
                <TR>
                  <TD className="font-semibold">صافي التغير في النقدية</TD>
                  <TD />
                  <TD />
                  <TD className={`font-mono font-semibold ${tone(data.netChange)}`}>{money(data.netChange)}</TD>
                </TR>
                <TR>
                  <TD className="font-semibold">رصيد النقدية آخر المدة</TD>
                  <TD />
                  <TD />
                  <TD className="bg-slate-50 font-mono font-bold">{money(data.closing)}</TD>
                </TR>
              </TBody>
            </Table>
            {data.roundingDifference !== 0 && <p className="text-xs text-slate-500">فرق تقريب في التوزيع: {money(data.roundingDifference)}</p>}
            <p className="text-xs text-slate-500">
              النقدية = الخزائن والبنوك والمحافظ وتحصيلات البطاقات. التحويل بينهم مش بيظهر لأنه مش بيغيّر إجمالي النقدية. كل قيد فيه فلوس
              بيتنسب للحساب المقابل ليه (مبيعات، مورد، مصروف، أصل...).
            </p>
            <button type="button" className="text-sm text-slate-600 underline" onClick={() => setShowAccounts((v) => !v)}>
              {showAccounts ? "اخفي" : "اعرض"} حسابات النقدية ({data.cashAccounts.length})
            </button>
            {showAccounts && (
              <Table>
                <THead>
                  <TR>
                    <TH>الحساب</TH>
                    <TH>أول المدة</TH>
                    <TH>آخر المدة</TH>
                  </TR>
                </THead>
                <TBody>
                  {data.cashAccounts.map((a) => (
                    <TR key={a.id}>
                      <TD><span className="font-mono">{a.code}</span> {a.name}</TD>
                      <TD className="font-mono">{money(a.opening)}</TD>
                      <TD className="font-mono">{money(a.closing)}</TD>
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

function SectionRows({ section }: { section: CashFlowSection }) {
  return (
    <>
      <TR>
        <TD className="bg-slate-50 font-semibold" colSpan={4}>{section.label}</TD>
      </TR>
      {section.lines.length === 0 ? (
        <TR>
          <TD className="text-xs text-slate-400" colSpan={4}>مفيش حركة</TD>
        </TR>
      ) : (
        section.lines.map((l) => (
          <TR key={l.accountId}>
            <TD className="ps-6 text-slate-600"><span className="font-mono text-xs">{l.code}</span> {l.name}</TD>
            <TD className="font-mono">{l.inflow ? money(l.inflow) : ""}</TD>
            <TD className="font-mono">{l.outflow ? money(l.outflow) : ""}</TD>
            <TD className={`font-mono ${tone(l.net)}`}>{money(l.net)}</TD>
          </TR>
        ))
      )}
      <TR>
        <TD className="font-semibold">صافي {section.label}</TD>
        <TD className="font-mono">{money(section.inflow)}</TD>
        <TD className="font-mono">{money(section.outflow)}</TD>
        <TD className={`font-mono font-semibold ${tone(section.net)}`}>{money(section.net)}</TD>
      </TR>
    </>
  );
}
