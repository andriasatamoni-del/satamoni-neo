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
import { AccountSelect, type AccountRef, Stat, money, round2, today, useActions, usePostable, VoidInline } from "./monthEndShared";

type DocKind = "INVOICE" | "RECEIPT" | "CREDIT_NOTE";
interface Customer {
  id: string;
  name: string;
  phone: string | null;
  taxRegistrationNumber: string | null;
  address: string | null;
  creditLimit: number | null;
  paymentTermsDays: number;
  account: AccountRef;
  isActive: boolean;
  notes: string | null;
  balance: number;
  overdue: number;
}
interface StatementLine {
  id: string;
  kind: DocKind;
  kindLabel: string;
  date: string;
  dueDate: string | null;
  documentNumber: string | null;
  amount: number;
  withholdingAmount: number;
  counterAccount: AccountRef;
  costCenter: AccountRef | null;
  status: "ACTIVE" | "VOIDED";
  voidReason: string | null;
  description: string | null;
  debit: number;
  credit: number;
  balance: number;
}
interface Statement { opening: number; closing: number; lines: StatementLine[] }
interface AgingRow {
  customerId: string;
  name: string;
  balance: number;
  current: number;
  d1_30: number;
  d31_60: number;
  d61_90: number;
  over90: number;
  unappliedCredit: number;
  ledgerBalance: number;
}
interface CostCenter { id: string; code: string; name: string; isActive: boolean }

const KIND_LABEL: Record<DocKind, string> = { INVOICE: "فاتورة آجل", RECEIPT: "تحصيل", CREDIT_NOTE: "إشعار دائن (مرتجع/خصم)" };
const emptyCustomer = { id: null as string | null, name: "", phone: "", trn: "", address: "", creditLimit: "", terms: "30", accountId: "", isActive: true, notes: "" };
const emptyDoc = { date: today(), dueDate: "", documentNumber: "", amount: "", wht: "", whtRate: "", counterAccountId: "", costCenterId: "", description: "", allowOverLimit: false };
const yearStart = () => `${today().slice(0, 4)}-01-01`;

// عملاء الآجل: شركات وتعاقدات وحفلات بتاخد دلوقتي وتدفع بعدين.
export function CreditCustomersPanel({ companyId, accounts, canManage }: { companyId: string; accounts: ChartAccount[]; canManage: boolean }) {
  const { action, messages, clear } = useActions();
  const postable = usePostable(accounts);
  const assets = postable.filter((a) => a.accountType === "ASSET");
  const revenueLike = postable.filter((a) => a.accountType === "REVENUE" || a.accountType === "EQUITY");
  const [view, setView] = useState<"list" | "aging">("list");
  const [form, setForm] = useState<typeof emptyCustomer | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [docKind, setDocKind] = useState<DocKind | null>(null);
  const [doc, setDoc] = useState(emptyDoc);
  const [range, setRange] = useState({ from: yearStart(), to: today() });
  const [asOf, setAsOf] = useState(today());

  const listQuery = useQuery({
    queryKey: ["accounting", "credit-customers", companyId],
    queryFn: () => apiRequest<Customer[]>(withCompany("/accounting/credit-customers", companyId)),
  });
  const statementQuery = useQuery({
    queryKey: ["accounting", "credit-statement", companyId, openId, range.from, range.to],
    queryFn: () => apiRequest<Statement>(withCompany(`/accounting/credit-customers/${openId}/statement?from=${range.from}&to=${range.to}`, companyId)),
    enabled: !!openId && range.from <= range.to,
  });
  const agingQuery = useQuery({
    queryKey: ["accounting", "credit-aging", companyId, asOf],
    queryFn: () => apiRequest<{ rows: AgingRow[]; totals: Omit<AgingRow, "customerId" | "name" | "unappliedCredit" | "ledgerBalance"> }>(withCompany(`/accounting/credit-customers/aging?asOf=${asOf}`, companyId)),
    enabled: view === "aging",
  });
  const centersQuery = useQuery({
    queryKey: ["accounting", "cost-centers", companyId],
    queryFn: () => apiRequest<CostCenter[]>(withCompany("/accounting/cost-centers", companyId)),
    enabled: docKind === "INVOICE" || docKind === "CREDIT_NOTE",
  });
  const customers = listQuery.data ?? [];
  const open = customers.find((c) => c.id === openId) ?? null;
  const centers = (centersQuery.data ?? []).filter((c) => c.isActive);

  const saveCustomer = action(
    () =>
      apiRequest<Customer>(form!.id ? `/accounting/credit-customers/${form!.id}` : "/accounting/credit-customers", {
        method: form!.id ? "PUT" : "POST",
        body: {
          companyId,
          name: form!.name.trim(),
          phone: form!.phone || undefined,
          taxRegistrationNumber: form!.trn || undefined,
          address: form!.address || undefined,
          creditLimit: form!.creditLimit === "" ? null : Number(form!.creditLimit),
          paymentTermsDays: Number(form!.terms) || 0,
          accountId: form!.accountId || undefined,
          isActive: form!.isActive,
          notes: form!.notes || undefined,
        },
      }),
    (c) => {
      setForm(null);
      return `اتحفظ العميل "${c.name}"`;
    }
  );
  const wht = docKind === "RECEIPT" ? (doc.wht ? Number(doc.wht) : doc.whtRate && doc.amount ? round2((Number(doc.amount) * Number(doc.whtRate)) / 100) : 0) : 0;
  const addDoc = action(
    () =>
      apiRequest<StatementLine>("/accounting/credit-customers/documents", {
        method: "POST",
        body: {
          companyId,
          customerId: openId,
          kind: docKind,
          date: doc.date,
          dueDate: docKind === "INVOICE" && doc.dueDate ? doc.dueDate : undefined,
          documentNumber: doc.documentNumber || undefined,
          amount: Number(doc.amount),
          withholdingAmount: wht || undefined,
          withholdingRate: wht && doc.whtRate ? Number(doc.whtRate) : undefined,
          counterAccountId: doc.counterAccountId || undefined,
          costCenterId: doc.costCenterId || undefined,
          description: doc.description || undefined,
          allowOverLimit: doc.allowOverLimit || undefined,
        },
      }),
    (d) => {
      setDocKind(null);
      setDoc(emptyDoc);
      return `اتسجّل: ${d.kindLabel} ${money(d.amount)}`;
    }
  );
  const voidDoc = action(
    (v: { id: string; reason: string }) => apiRequest(`/accounting/credit-customers/documents/${v.id}/void`, { method: "POST", body: { companyId, reason: v.reason } }),
    () => "المستند اتلغى واتعمل له قيد عكسي"
  );

  const totalBalance = round2(customers.reduce((t, c) => t + c.balance, 0));
  const totalOverdue = round2(customers.reduce((t, c) => t + c.overdue, 0));
  const canSaveDoc = Number(doc.amount) > 0 && (docKind !== "RECEIPT" || (!!doc.counterAccountId && wht < Number(doc.amount)));

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>عملاء الآجل</CardTitle>
        <div className="flex gap-2">
          <Button size="sm" variant={view === "list" ? "primary" : "secondary"} onClick={() => setView("list")}>العملاء</Button>
          <Button size="sm" variant={view === "aging" ? "primary" : "secondary"} onClick={() => setView("aging")}>أعمار الديون</Button>
          {canManage && !form && (
            <Button size="sm" variant="secondary" onClick={() => { clear(); setForm({ ...emptyCustomer }); }}>+ عميل</Button>
          )}
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        <p className="text-xs text-slate-500">
          الفاتورة بتزوّد رصيد العميل (مدين العملاء / دائن الإيراد)، والتحصيل بيقلله (مدين الخزنة أو البنك / دائن العملاء). لو العميل شركة وخصم ضريبة من المنبع اكتبها في التحصيل وهتروح لحساب الضرائب المخصومة لنا وتظهر في شاشة ضرائب الخصم. الفاتورة هنا من غير ضريبة قيمة مضافة - لو عليها ضريبة سجّلها كمان من شاشة ضريبة القيمة المضافة. لرصيد قديم اعمل فاتورة على حساب «أرصدة افتتاحية».
        </p>
        {messages}

        {form && (
          <form className="grid grid-cols-1 gap-3 rounded border border-slate-200 p-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); saveCustomer.mutate(undefined); }}>
            <Field label="الاسم"><Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="التليفون"><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
            <Field label="رقم التسجيل الضريبي"><Input value={form.trn} onChange={(e) => setForm({ ...form, trn: e.target.value })} /></Field>
            <Field label="العنوان"><Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
            <Field label="حد الائتمان (فاضي = مفتوح)"><Input type="number" min="0" value={form.creditLimit} onChange={(e) => setForm({ ...form, creditLimit: e.target.value })} /></Field>
            <Field label="مدة السداد (يوم)"><Input type="number" min="0" max="365" value={form.terms} onChange={(e) => setForm({ ...form, terms: e.target.value })} /></Field>
            <Field label="حساب العميل (فاضي = حساب العملاء الافتراضي)">
              <AccountSelect value={form.accountId} onChange={(v) => setForm({ ...form, accountId: v })} options={assets} placeholder="الافتراضي" />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> فعّال
            </label>
            <div className="flex gap-2 sm:col-span-4">
              <Button type="submit" size="sm" disabled={saveCustomer.isPending}>حفظ</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setForm(null)}>رجوع</Button>
            </div>
          </form>
        )}

        {view === "list" && (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="إجمالي المستحق على العملاء" value={totalBalance} strong />
              <Stat label="منه متأخر عن ميعاده" value={totalOverdue} tone={totalOverdue > 0 ? "bad" : undefined} />
            </div>
            {customers.length === 0 ? (
              <EmptyState>مفيش عملاء آجل لسه</EmptyState>
            ) : (
              <Table>
                <THead><TR><TH>العميل</TH><TH>الرصيد</TH><TH>متأخر</TH><TH>حد الائتمان</TH><TH>مدة السداد</TH><TH /></TR></THead>
                <TBody>
                  {customers.map((c) => (
                    <TR key={c.id} className={openId === c.id ? "bg-slate-50" : ""}>
                      <TD>
                        {c.name} {!c.isActive && <Badge>موقوف</Badge>}
                        {c.phone && <div className="text-xs text-slate-500">{c.phone}</div>}
                      </TD>
                      <TD className="font-mono">{money(c.balance)}</TD>
                      <TD className={`font-mono ${c.overdue > 0 ? "text-red-700" : ""}`}>{money(c.overdue)}</TD>
                      <TD className={`font-mono ${c.creditLimit != null && c.balance > c.creditLimit ? "text-red-700" : ""}`}>{c.creditLimit == null ? "مفتوح" : money(c.creditLimit)}</TD>
                      <TD>{c.paymentTermsDays} يوم</TD>
                      <TD className="flex gap-1">
                        <Button size="sm" variant="ghost" onClick={() => { clear(); setDocKind(null); setOpenId(openId === c.id ? null : c.id); }}>{openId === c.id ? "قفل" : "كشف حساب"}</Button>
                        {canManage && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              clear();
                              setForm({ id: c.id, name: c.name, phone: c.phone ?? "", trn: c.taxRegistrationNumber ?? "", address: c.address ?? "", creditLimit: c.creditLimit == null ? "" : String(c.creditLimit), terms: String(c.paymentTermsDays), accountId: c.account.id, isActive: c.isActive, notes: c.notes ?? "" });
                            }}
                          >
                            تعديل
                          </Button>
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </>
        )}

        {view === "list" && open && (
          <div className="space-y-3 rounded border border-slate-300 p-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div className="font-semibold">كشف حساب {open.name} <span className="text-xs text-slate-500">({open.account.code} {open.account.name})</span></div>
              <div className="flex flex-wrap items-end gap-2">
                <Field label="من"><Input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
                <Field label="إلى"><Input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
                {canManage &&
                  (Object.keys(KIND_LABEL) as DocKind[]).map((k) => (
                    <Button key={k} size="sm" variant={docKind === k ? "primary" : "secondary"} onClick={() => { clear(); setDocKind(docKind === k ? null : k); setDoc(emptyDoc); }}>
                      + {KIND_LABEL[k]}
                    </Button>
                  ))}
              </div>
            </div>

            {docKind && (
              <form className="grid grid-cols-1 gap-3 rounded bg-slate-50 p-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); addDoc.mutate(undefined); }}>
                <Field label="التاريخ"><Input type="date" value={doc.date} max={today()} onChange={(e) => setDoc({ ...doc, date: e.target.value })} /></Field>
                <Field label={docKind === "RECEIPT" ? "إجمالي اللي اتقفل من حسابه" : "المبلغ"}>
                  <Input type="number" step="0.01" min="0" value={doc.amount} onChange={(e) => setDoc({ ...doc, amount: e.target.value })} />
                </Field>
                <Field label="رقم المستند"><Input value={doc.documentNumber} onChange={(e) => setDoc({ ...doc, documentNumber: e.target.value })} /></Field>
                {docKind === "INVOICE" && (
                  <Field label={`الاستحقاق (فاضي = بعد ${open.paymentTermsDays} يوم)`}><Input type="date" value={doc.dueDate} onChange={(e) => setDoc({ ...doc, dueDate: e.target.value })} /></Field>
                )}
                {docKind === "RECEIPT" && (
                  <>
                    <Field label="ضريبة خصم من المنبع %"><Input type="number" step="0.5" min="0" value={doc.whtRate} onChange={(e) => setDoc({ ...doc, whtRate: e.target.value, wht: "" })} /></Field>
                    <Field label="أو مبلغ الخصم"><Input type="number" step="0.01" min="0" value={doc.wht} placeholder={wht ? String(wht) : ""} onChange={(e) => setDoc({ ...doc, wht: e.target.value })} /></Field>
                  </>
                )}
                <Field
                  label={docKind === "RECEIPT" ? `اتحصّل في (صافي ${money(round2((Number(doc.amount) || 0) - wht))})` : docKind === "INVOICE" ? "حساب الإيراد (فاضي = المبيعات)" : "الحساب المقابل (فاضي = مردودات المبيعات)"}
                >
                  <AccountSelect
                    value={doc.counterAccountId}
                    onChange={(v) => setDoc({ ...doc, counterAccountId: v })}
                    options={docKind === "RECEIPT" ? assets : docKind === "INVOICE" ? revenueLike : postable}
                    placeholder={docKind === "RECEIPT" ? "اختار الخزنة أو البنك" : "الافتراضي"}
                  />
                </Field>
                {docKind !== "RECEIPT" && centers.length > 0 && (
                  <Field label="مركز التكلفة">
                    <Select value={doc.costCenterId} onChange={(e) => setDoc({ ...doc, costCenterId: e.target.value })}>
                      <option value="">بدون</option>
                      {centers.map((c) => <option key={c.id} value={c.id}>{c.code} - {c.name}</option>)}
                    </Select>
                  </Field>
                )}
                <Field label="البيان"><Input value={doc.description} onChange={(e) => setDoc({ ...doc, description: e.target.value })} /></Field>
                {docKind === "INVOICE" && open.creditLimit != null && open.balance + (Number(doc.amount) || 0) > open.creditLimit && (
                  <label className="flex items-center gap-2 text-sm text-amber-800 sm:col-span-2">
                    <input type="checkbox" checked={doc.allowOverLimit} onChange={(e) => setDoc({ ...doc, allowOverLimit: e.target.checked })} />
                    الفاتورة هتعدّي حد الائتمان ({money(open.creditLimit)}) - موافق
                  </label>
                )}
                <div className="flex gap-2 sm:col-span-4">
                  <Button type="submit" size="sm" disabled={!canSaveDoc || addDoc.isPending}>تسجيل</Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setDocKind(null)}>رجوع</Button>
                </div>
              </form>
            )}

            {statementQuery.data && (
              <Table>
                <THead><TR><TH>التاريخ</TH><TH>المستند</TH><TH>مدين</TH><TH>دائن</TH><TH>الرصيد</TH><TH>الاستحقاق</TH>{canManage && <TH />}</TR></THead>
                <TBody>
                  <TR className="bg-slate-50">
                    <TD colSpan={4}>رصيد أول المدة</TD>
                    <TD className="font-mono font-semibold">{money(statementQuery.data.opening)}</TD>
                    <TD colSpan={canManage ? 2 : 1} />
                  </TR>
                  {statementQuery.data.lines.map((l) => (
                    <TR key={l.id} className={l.status === "VOIDED" ? "opacity-50" : ""}>
                      <TD className="text-xs">{l.date}</TD>
                      <TD className="text-xs">
                        {l.kindLabel}
                        {l.documentNumber ? ` ${l.documentNumber}` : ""}
                        {l.withholdingAmount > 0 && <span className="text-slate-500"> (خصم ضريبة {money(l.withholdingAmount)})</span>}
                        {l.costCenter && <Badge tone="info" className="ms-1">{l.costCenter.name}</Badge>}
                        {l.status === "VOIDED" && <Badge className="ms-1">ملغي: {l.voidReason}</Badge>}
                        {l.description && <div className="text-slate-500">{l.description}</div>}
                      </TD>
                      <TD className="font-mono">{l.debit ? money(l.debit) : ""}</TD>
                      <TD className="font-mono">{l.credit ? money(l.credit) : ""}</TD>
                      <TD className="font-mono">{money(l.balance)}</TD>
                      <TD className={`text-xs ${l.dueDate && l.dueDate < today() ? "text-red-700" : ""}`}>{l.dueDate ?? ""}</TD>
                      {canManage && <TD>{l.status === "ACTIVE" && <VoidInline pending={voidDoc.isPending} onConfirm={(reason) => voidDoc.mutate({ id: l.id, reason })} />}</TD>}
                    </TR>
                  ))}
                  <TR className="bg-slate-50">
                    <TD colSpan={4}>الرصيد في آخر الفترة</TD>
                    <TD className="font-mono font-bold">{money(statementQuery.data.closing)}</TD>
                    <TD colSpan={canManage ? 2 : 1} />
                  </TR>
                </TBody>
              </Table>
            )}
          </div>
        )}

        {view === "aging" && (
          <>
            <Field label="في تاريخ"><Input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className="w-44" /></Field>
            {!agingQuery.data || agingQuery.data.rows.length === 0 ? (
              <EmptyState>مفيش أرصدة على العملاء</EmptyState>
            ) : (
              <Table>
                <THead><TR><TH>العميل</TH><TH>الرصيد</TH><TH>لسه مااستحقش</TH><TH>1-30 يوم</TH><TH>31-60</TH><TH>61-90</TH><TH>أكتر من 90</TH><TH>في الدفاتر</TH></TR></THead>
                <TBody>
                  {agingQuery.data.rows.map((r) => (
                    <TR key={r.customerId}>
                      <TD>{r.name}{r.unappliedCredit > 0 && <div className="text-xs text-emerald-700">دافع زيادة {money(r.unappliedCredit)}</div>}</TD>
                      <TD className="font-mono font-semibold">{money(r.balance)}</TD>
                      <TD className="font-mono">{money(r.current)}</TD>
                      <TD className="font-mono">{money(r.d1_30)}</TD>
                      <TD className="font-mono">{money(r.d31_60)}</TD>
                      <TD className="font-mono">{money(r.d61_90)}</TD>
                      <TD className={`font-mono ${r.over90 > 0 ? "text-red-700" : ""}`}>{money(r.over90)}</TD>
                      <TD className={`font-mono text-xs ${Math.abs(r.ledgerBalance - r.balance) > 0.01 ? "text-red-700" : "text-slate-500"}`}>{money(r.ledgerBalance)}</TD>
                    </TR>
                  ))}
                  <TR className="bg-slate-50 font-semibold">
                    <TD>الإجمالي</TD>
                    <TD className="font-mono">{money(agingQuery.data.totals.balance)}</TD>
                    <TD className="font-mono">{money(agingQuery.data.totals.current)}</TD>
                    <TD className="font-mono">{money(agingQuery.data.totals.d1_30)}</TD>
                    <TD className="font-mono">{money(agingQuery.data.totals.d31_60)}</TD>
                    <TD className="font-mono">{money(agingQuery.data.totals.d61_90)}</TD>
                    <TD className="font-mono">{money(agingQuery.data.totals.over90)}</TD>
                    <TD />
                  </TR>
                </TBody>
              </Table>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}
