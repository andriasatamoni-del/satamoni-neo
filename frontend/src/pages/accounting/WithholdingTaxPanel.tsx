import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "../../shared/api/client";
import { withCompany } from "../../shared/company/CompanyContext";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Button } from "../../shared/ui/Button";
import { Field, Input, Select } from "../../shared/ui/Field";
import { Badge } from "../../shared/ui/Badge";
import { EmptyState, TBody, TD, TH, THead, TR, Table } from "../../shared/ui/Table";
import type { ChartAccount } from "./ChartOfAccountsTree";
import { AccountSelect, Stat, money, round2, today, useActions, usePostable, VoidInline } from "./monthEndShared";

type Kind = "WITHHELD_FROM_SUPPLIER" | "WITHHELD_BY_CUSTOMER" | "PAYMENT";
interface WhtDoc {
  id: string;
  kind: Kind;
  kindLabel: string;
  date: string;
  documentNumber: string | null;
  partyName: string | null;
  taxRegistrationNumber: string | null;
  fromCustomerReceipt: boolean;
  baseAmount: number;
  rate: number | null;
  taxAmount: number;
  counterAccount: { code: string; name: string };
  status: "ACTIVE" | "VOIDED";
  voidReason: string | null;
}
interface WhtReport {
  previousPayable: number;
  withheldFromSuppliers: number;
  payments: number;
  closingPayable: number;
  withheldByCustomers: number;
  byParty: { partyName: string; taxRegistrationNumber: string | null; baseAmount: number; taxAmount: number; count: number }[];
  ledgerPayable: number | null;
  ledgerReceivable: number | null;
  documents: WhtDoc[];
  blockers: string[];
}
interface Supplier { id: string; name: string }

/** الربع اللي فات (التوريد بيكون عن الربع اللي خلص) */
export function previousQuarter(date = today()): string {
  const y = Number(date.slice(0, 4));
  const q = Math.ceil(Number(date.slice(5, 7)) / 3);
  return q === 1 ? `${y - 1}-Q4` : `${y}-Q${q - 1}`;
}
export const currentQuarter = (date = today()) => `${date.slice(0, 4)}-Q${Math.ceil(Number(date.slice(5, 7)) / 3)}`;

const KIND_LABEL: Record<Kind, string> = {
  WITHHELD_FROM_SUPPLIER: "خصمنا من مورد",
  WITHHELD_BY_CUSTOMER: "عميل خصم مننا",
  PAYMENT: "توريد للمصلحة",
};
const emptyForm = { date: today(), quarter: previousQuarter(), supplierId: "", partyName: "", trn: "", documentNumber: "", base: "", rate: "1", tax: "", counterAccountId: "", notes: "" };

// ضرائب الخصم والتحصيل تحت حساب (نموذج 41) - كل ربع سنة.
export function WithholdingTaxPanel({ companyId, accounts, canManage }: { companyId: string; accounts: ChartAccount[]; canManage: boolean }) {
  const { action, messages, clear } = useActions();
  const postable = usePostable(accounts);
  const assets = postable.filter((a) => a.accountType === "ASSET");
  const [quarter, setQuarter] = useState(currentQuarter());
  const [kind, setKind] = useState<Kind | null>(null);
  const [form, setForm] = useState(emptyForm);

  const reportQuery = useQuery({
    queryKey: ["accounting", "wht", companyId, quarter],
    queryFn: () => apiRequest<WhtReport>(withCompany(`/accounting/withholding-tax/report?quarter=${quarter}`, companyId)),
    enabled: /^\d{4}-Q[1-4]$/.test(quarter),
  });
  const suppliersQuery = useQuery({
    queryKey: ["procurement", "suppliers", companyId],
    queryFn: () => apiRequest<Supplier[]>(withCompany("/procurement/suppliers", companyId)),
    enabled: kind === "WITHHELD_FROM_SUPPLIER",
  });
  const r = reportQuery.data;
  const suppliers = Array.isArray(suppliersQuery.data) ? suppliersQuery.data : [];

  const autoTax = form.base && form.rate ? round2((Number(form.base) * Number(form.rate)) / 100) : 0;
  const tax = form.tax ? Number(form.tax) : autoTax;

  const register = action(
    () =>
      apiRequest<WhtDoc>("/accounting/withholding-tax/documents", {
        method: "POST",
        body: {
          companyId,
          kind,
          date: form.date,
          quarter: kind === "PAYMENT" ? form.quarter : undefined,
          supplierId: kind === "WITHHELD_FROM_SUPPLIER" ? form.supplierId || undefined : undefined,
          partyName: form.partyName || undefined,
          taxRegistrationNumber: form.trn || undefined,
          documentNumber: form.documentNumber || undefined,
          baseAmount: kind === "PAYMENT" ? undefined : Number(form.base) || 0,
          rate: kind === "PAYMENT" ? undefined : Number(form.rate) || undefined,
          taxAmount: tax,
          counterAccountId: form.counterAccountId || undefined,
          notes: form.notes || undefined,
        },
      }),
    (d) => {
      setKind(null);
      setForm(emptyForm);
      return `اتسجّل: ${d.kindLabel} ${money(d.taxAmount)}`;
    }
  );
  const voidDoc = action(
    (v: { id: string; reason: string }) => apiRequest(`/accounting/withholding-tax/documents/${v.id}/void`, { method: "POST", body: { companyId, reason: v.reason } }),
    () => "المستند اتلغى واتعمل له قيد عكسي"
  );

  const mismatch = r && r.ledgerPayable != null && Math.abs(r.ledgerPayable - r.closingPayable) > 0.01;
  const needsCounter = kind === "PAYMENT" || kind === "WITHHELD_BY_CUSTOMER" || (kind === "WITHHELD_FROM_SUPPLIER" && !form.supplierId);
  const canSave = tax > 0 && (!needsCounter || !!form.counterAccountId) && (kind === "PAYMENT" || !!form.partyName.trim() || !!form.supplierId);

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>ضرائب الخصم والتحصيل تحت حساب</CardTitle>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="الربع">
            <Input value={quarter} onChange={(e) => setQuarter(e.target.value.toUpperCase())} placeholder="2026-Q1" className="w-28" />
          </Field>
          {canManage &&
            (Object.keys(KIND_LABEL) as Kind[]).map((k) => (
              <Button key={k} size="sm" variant={kind === k ? "primary" : "secondary"} onClick={() => { clear(); setKind(kind === k ? null : k); setForm(emptyForm); }}>
                + {KIND_LABEL[k]}
              </Button>
            ))}
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        <p className="text-xs text-slate-500">
          لما تدفع لمورد وتخصم منه نسبة (1% توريدات، 3% خدمات...) الخصم بيقلل رصيد المورد ويبقى عليك للمصلحة، وتورده كل ربع سنة مع نموذج 41. ولو عميل شركة خصم منك، المبلغ بيبقى ليك عند المصلحة. تحصيلات عملاء الآجل اللي فيها خصم بتتسجل هنا لوحدها.
        </p>
        {messages}
        {r?.blockers.map((b) => <p key={b} className="rounded bg-amber-50 px-2 py-1 text-sm text-amber-800">{b}</p>)}

        {kind && (
          <form className="grid grid-cols-1 gap-3 rounded border border-slate-200 p-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); register.mutate(undefined); }}>
            <Field label="التاريخ"><Input type="date" value={form.date} max={today()} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
            {kind === "PAYMENT" ? (
              <Field label="عن ربع"><Input value={form.quarter} onChange={(e) => setForm({ ...form, quarter: e.target.value.toUpperCase() })} /></Field>
            ) : (
              <>
                {kind === "WITHHELD_FROM_SUPPLIER" && (
                  <Field label="المورد">
                    <Select value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })}>
                      <option value="">مورد مش متسجّل (اكتب الاسم)</option>
                      {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </Select>
                  </Field>
                )}
                <Field label={kind === "WITHHELD_FROM_SUPPLIER" ? "الاسم (اختياري لو اخترت مورد)" : "اسم العميل"}>
                  <Input value={form.partyName} onChange={(e) => setForm({ ...form, partyName: e.target.value })} />
                </Field>
                <Field label="رقم التسجيل الضريبي"><Input value={form.trn} onChange={(e) => setForm({ ...form, trn: e.target.value })} /></Field>
                <Field label="المبلغ الأساسي (قبل الخصم)"><Input type="number" step="0.01" value={form.base} onChange={(e) => setForm({ ...form, base: e.target.value })} /></Field>
                <Field label="النسبة %"><Input type="number" step="0.5" value={form.rate} onChange={(e) => setForm({ ...form, rate: e.target.value })} /></Field>
              </>
            )}
            <Field label={kind === "PAYMENT" ? "المبلغ المورّد" : `الضريبة${autoTax ? ` (محسوبة ${money(autoTax)})` : ""}`}>
              <Input type="number" step="0.01" value={form.tax} placeholder={autoTax ? String(autoTax) : ""} onChange={(e) => setForm({ ...form, tax: e.target.value })} />
            </Field>
            <Field label="رقم المستند"><Input value={form.documentNumber} onChange={(e) => setForm({ ...form, documentNumber: e.target.value })} /></Field>
            {needsCounter && (
              <Field label={kind === "PAYMENT" ? "اتدفع من" : kind === "WITHHELD_BY_CUSTOMER" ? "الحساب المقابل (العميل أو الإيراد)" : "الحساب المقابل"}>
                <AccountSelect value={form.counterAccountId} onChange={(v) => setForm({ ...form, counterAccountId: v })} options={kind === "PAYMENT" ? assets : postable} />
              </Field>
            )}
            {kind === "WITHHELD_FROM_SUPPLIER" && form.supplierId && <p className="text-xs text-slate-500 sm:col-span-2">هيتخصم من رصيد المورد في حساب الموردين.</p>}
            <div className="flex gap-2 sm:col-span-4">
              <Button type="submit" size="sm" disabled={!canSave || register.isPending}>تسجيل {money(tax)}</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setKind(null)}>رجوع</Button>
            </div>
          </form>
        )}

        {r && (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
              <Stat label="مستحق من قبل" value={r.previousPayable} />
              <Stat label="خصمناه من موردين" value={r.withheldFromSuppliers} />
              <Stat label="اتورّد" value={r.payments} />
              <Stat label="المستحق للمصلحة" value={r.closingPayable} strong tone={r.closingPayable > 0 ? "bad" : undefined} />
              <Stat label="عملاء خصموا مننا" value={r.withheldByCustomers} hint="رصيد لينا" />
              {r.ledgerPayable != null && <Stat label="رصيد الحساب في الدفاتر" value={r.ledgerPayable} tone={mismatch ? "bad" : "good"} hint={mismatch ? "مش مطابق - فيه قيود يدوي على الحساب" : "مطابق"} />}
            </div>

            {r.byParty.length > 0 && (
              <div>
                <div className="mb-1 text-sm font-semibold">بيان نموذج 41 (الموردين اللي اتخصم منهم في الربع)</div>
                <Table>
                  <THead><TR><TH>الاسم</TH><TH>رقم التسجيل</TH><TH>عدد</TH><TH>المبلغ الأساسي</TH><TH>الضريبة</TH></TR></THead>
                  <TBody>
                    {r.byParty.map((p) => (
                      <TR key={`${p.partyName}|${p.taxRegistrationNumber}`}>
                        <TD>{p.partyName}</TD>
                        <TD className="font-mono">{p.taxRegistrationNumber ?? <span className="text-amber-700">ناقص</span>}</TD>
                        <TD>{p.count}</TD>
                        <TD className="font-mono">{money(p.baseAmount)}</TD>
                        <TD className="font-mono">{money(p.taxAmount)}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            )}

            {r.documents.length === 0 ? (
              <EmptyState>مفيش مستندات في الربع ده</EmptyState>
            ) : (
              <Table>
                <THead><TR><TH>التاريخ</TH><TH>النوع</TH><TH>الطرف</TH><TH>الأساسي</TH><TH>الضريبة</TH><TH>الحساب المقابل</TH>{canManage && <TH />}</TR></THead>
                <TBody>
                  {r.documents.map((d) => (
                    <TR key={d.id} className={d.status === "VOIDED" ? "opacity-50" : ""}>
                      <TD className="text-xs">{d.date}</TD>
                      <TD className="text-xs">
                        {d.kindLabel}
                        {d.fromCustomerReceipt && <Badge tone="info" className="ms-1">من تحصيل آجل</Badge>}
                        {d.status === "VOIDED" && <Badge className="ms-1">ملغي</Badge>}
                      </TD>
                      <TD className="text-xs">{d.partyName ?? "-"}{d.documentNumber ? ` (${d.documentNumber})` : ""}</TD>
                      <TD className="font-mono">{d.kind === "PAYMENT" ? "-" : money(d.baseAmount)}</TD>
                      <TD className="font-mono">{money(d.taxAmount)}</TD>
                      <TD className="text-xs">{d.counterAccount.code} {d.counterAccount.name}</TD>
                      {canManage && (
                        <TD>{d.status === "ACTIVE" && !d.fromCustomerReceipt && <VoidInline pending={voidDoc.isPending} onConfirm={(reason) => voidDoc.mutate({ id: d.id, reason })} />}</TD>
                      )}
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
