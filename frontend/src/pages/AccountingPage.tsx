import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest, ApiError } from "../shared/api/client";
import { useCan } from "../shared/auth/AuthContext";
import { PERMISSION } from "../shared/auth/permissions";
import { PageHeader } from "../shared/ui/PageHeader";
import { Card, CardBody, CardHeader, CardTitle } from "../shared/ui/Card";
import { Button } from "../shared/ui/Button";
import { Field, Input, Select } from "../shared/ui/Field";
import { Badge } from "../shared/ui/Badge";
import { EmptyState, TBody, TD, TH, THead, TR, Table } from "../shared/ui/Table";
import { ListFilters } from "../shared/ui/ListFilters";
import { Pagination } from "../shared/ui/Pagination";
import { useListState } from "../shared/ui/useListState";
import { usePaginatedQuery } from "../shared/api/usePaginatedQuery";
import { useCompany, withCompany } from "../shared/company/CompanyContext";
import { PostingAccountsPanel } from "./accounting/PostingAccountsPanel";
import { CompanySettingsPanel } from "./accounting/CompanySettingsPanel";

interface Account { id: string; code: string; name: string; accountType: string; isActive: boolean; isPostable?: boolean; companyId?: string; }
interface JournalEntryLine { accountId: string; debit: number; credit: number; description: string | null; }
interface JournalEntry {
  id: string; entryNumber: string | null; entryDate: string; description: string | null;
  sourceType: string; sourceId: string | null; status: string; lines: JournalEntryLine[];
  reversalOfEntryId: string | null;
}
interface AccountingPeriod { year: number; month: number; status: string; closedBy: string | null; closedAt: string | null; }
interface FiscalYearClosing { id: string; year: number; netIncome: number; closedBy: string | null; closedAt: string; journalEntryId: string; }

const MONTH_LABELS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

const ACCOUNT_TYPES = ["ASSET", "LIABILITY", "EQUITY", "REVENUE", "COGS", "EXPENSE"];
const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  ASSET: "أصول", LIABILITY: "التزامات", EQUITY: "حقوق ملكية", REVENUE: "إيرادات", COGS: "تكلفة المبيعات", EXPENSE: "مصروفات",
};

type LineInput = { accountId: string; debit: string; credit: string };

export function AccountingPage() {
  const queryClient = useQueryClient();
  const allowed = useCan();
  const canManage = allowed(PERMISSION.ACCOUNTING_MANAGE);
  const canCreateEntry = allowed(PERMISSION.ACCOUNTING_CREATE);
  const canPostEntry = allowed(PERMISSION.ACCOUNTING_POST);
  const canClosePeriod = allowed(PERMISSION.ACCOUNTING_CLOSE_PERIOD);
  const canCloseYear = allowed(PERMISSION.ACCOUNTING_CLOSE_YEAR);
  const { companyId, current: currentCompany, isGroupView } = useCompany();
  const canEditCompanies = allowed(PERMISSION.COMPANIES_MANAGE);
  const accountsQuery = useQuery({ queryKey: ["accounting", "accounts", companyId], queryFn: () => apiRequest<Account[]>(withCompany("/accounting/accounts", companyId)) });
  const entriesList = useListState(["q", "status", "sourceType", "from", "to"] as const, { prefix: "je." });
  const entriesQuery = usePaginatedQuery<JournalEntry>(["accounting", "journal-entries"], "/accounting/journal-entries", { ...entriesList.params, companyId });

  const [accountForm, setAccountForm] = useState({ code: "", name: "", accountType: "ASSET" });
  const [accountError, setAccountError] = useState<string | null>(null);
  const createAccount = useMutation({
    mutationFn: () => apiRequest("/accounting/accounts", { method: "POST", body: { ...accountForm, companyId: companyId ?? undefined } }),
    onSuccess: () => {
      setAccountForm({ code: "", name: "", accountType: "ASSET" });
      setAccountError(null);
      queryClient.invalidateQueries({ queryKey: ["accounting", "accounts"] });
    },
    onError: (err) => setAccountError(err instanceof ApiError ? err.message : "حصل خطأ غير متوقع"),
  });

  const [entryDescription, setEntryDescription] = useState("");
  const [lines, setLines] = useState<LineInput[]>([
    { accountId: "", debit: "", credit: "" },
    { accountId: "", debit: "", credit: "" },
  ]);
  const [entryError, setEntryError] = useState<string | null>(null);
  const createEntry = useMutation({
    mutationFn: () =>
      apiRequest("/accounting/journal-entries", {
        method: "POST",
        body: {
          companyId: companyId ?? undefined,
          description: entryDescription || undefined,
          lines: lines.map((l) => ({ accountId: l.accountId, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0 })),
        },
      }),
    onSuccess: () => {
      setEntryDescription("");
      setLines([{ accountId: "", debit: "", credit: "" }, { accountId: "", debit: "", credit: "" }]);
      setEntryError(null);
      queryClient.invalidateQueries({ queryKey: ["accounting", "journal-entries"] });
    },
    onError: (err) => setEntryError(err instanceof ApiError ? err.message : "حصل خطأ غير متوقع"),
  });

  const reverseEntry = useMutation({
    mutationFn: (id: string) => apiRequest(`/accounting/journal-entries/${id}/reverse`, { method: "POST", body: {} }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["accounting", "journal-entries"] }),
  });

  const [postError, setPostError] = useState<string | null>(null);
  const postEntry = useMutation({
    mutationFn: (id: string) => apiRequest(`/accounting/journal-entries/${id}/post`, { method: "POST" }),
    onSuccess: () => {
      setPostError(null);
      queryClient.invalidateQueries({ queryKey: ["accounting", "journal-entries"] });
    },
    onError: (err) => setPostError(err instanceof ApiError ? err.message : "حصل خطأ غير متوقع"),
  });

  const [closeYear, setCloseYear] = useState(() => new Date().getFullYear());
  const periodsQuery = useQuery({
    queryKey: ["accounting", "periods", closeYear],
    queryFn: () => apiRequest<AccountingPeriod[]>(`/accounting/periods?year=${closeYear}`),
  });
  const fiscalYearClosingsQuery = useQuery({
    queryKey: ["accounting", "fiscal-year-closings", companyId],
    queryFn: () => apiRequest<FiscalYearClosing[]>(withCompany("/accounting/fiscal-year-closings", companyId)),
  });
  const fiscalYearClosingsList = useListState([] as const, { prefix: "fiscalYearClosings." });
  const fiscalYearClosingsPageQuery = usePaginatedQuery<FiscalYearClosing>(["accounting", "fiscal-year-closings"], "/accounting/fiscal-year-closings", { ...fiscalYearClosingsList.params, companyId });
  const [closeError, setCloseError] = useState<string | null>(null);

  const closePeriodMutation = useMutation({
    mutationFn: (month: number) => apiRequest(`/accounting/periods/${closeYear}/${month}/close`, { method: "POST" }),
    onSuccess: () => {
      setCloseError(null);
      queryClient.invalidateQueries({ queryKey: ["accounting", "periods"] });
    },
    onError: (err) => setCloseError(err instanceof ApiError ? err.message : "حصل خطأ غير متوقع"),
  });

  const closeFiscalYearMutation = useMutation({
    mutationFn: () => apiRequest("/accounting/fiscal-year-closings", { method: "POST", body: { year: closeYear, companyId: companyId ?? undefined } }),
    onSuccess: () => {
      setCloseError(null);
      queryClient.invalidateQueries({ queryKey: ["accounting", "fiscal-year-closings"] });
      queryClient.invalidateQueries({ queryKey: ["accounting", "journal-entries"] });
    },
    onError: (err) => setCloseError(err instanceof ApiError ? err.message : "حصل خطأ غير متوقع"),
  });

  const periodsByMonth = new Map((periodsQuery.data ?? []).map((p) => [p.month, p]));
  const allMonthsClosed = Array.from({ length: 12 }, (_, i) => i + 1).every((m) => periodsByMonth.get(m)?.status === "CLOSED");
  const yearAlreadyClosed = (fiscalYearClosingsQuery.data ?? []).some((c) => c.year === closeYear);

  function accountLabel(id: string): string {
    const account = accountsQuery.data?.find((a) => a.id === id);
    return account ? `${account.code} - ${account.name}` : id.slice(0, 8);
  }

  function updateLine(index: number, patch: Partial<LineInput>) {
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }

  const totalDebit = lines.reduce((sum, l) => sum + (Number(l.debit) || 0), 0);
  const totalCredit = lines.reduce((sum, l) => sum + (Number(l.credit) || 0), 0);
  const balanced = totalDebit === totalCredit;
  const accounts = accountsQuery.data ?? [];
  const accountsList = useListState([] as const, { prefix: "accounts." });
  const accountsPageQuery = usePaginatedQuery<Account>(["accounting", "accounts"], "/accounting/accounts", { ...accountsList.params, companyId });
  const entries = entriesQuery.data?.items ?? [];

  const STATUS_META: Record<string, { label: string; tone: "success" | "danger" | "neutral" }> = {
    POSTED: { label: "مرحّل", tone: "success" },
    REVERSED: { label: "معكوس", tone: "danger" },
    DRAFT: { label: "مسودة", tone: "neutral" },
  };

  return (
    <div>
      <PageHeader title="المحاسبة" description={currentCompany ? `دليل الحسابات والقيود اليومية - ${currentCompany.name}` : "دليل الحسابات والقيود اليومية"} />
      {isGroupView && (
        <p className="mb-6 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
          إنت شايف كل الشركات مع بعض (عرض غير مجمّع ومن غير استبعاد المعاملات بين الشركات). عشان تضيف حساب أو قيد أو تقفل سنة، اختار شركة من فوق.
        </p>
      )}

      <div className={`mb-6 grid grid-cols-1 gap-6 ${canManage ? "lg:grid-cols-2" : ""}`}>
        {canManage && !isGroupView && (
          <Card>
            <CardHeader>
              <CardTitle>إضافة حساب لدليل الحسابات</CardTitle>
            </CardHeader>
            <CardBody>
              <form onSubmit={(e: FormEvent) => { e.preventDefault(); createAccount.mutate(); }} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <Field label="الكود">
                    <Input required value={accountForm.code} onChange={(e) => setAccountForm({ ...accountForm, code: e.target.value })} />
                  </Field>
                  <Field label="اسم الحساب">
                    <Input required value={accountForm.name} onChange={(e) => setAccountForm({ ...accountForm, name: e.target.value })} />
                  </Field>
                  <Field label="النوع">
                    <Select value={accountForm.accountType} onChange={(e) => setAccountForm({ ...accountForm, accountType: e.target.value })}>
                      {ACCOUNT_TYPES.map((t) => <option key={t} value={t}>{ACCOUNT_TYPE_LABELS[t]}</option>)}
                    </Select>
                  </Field>
                </div>
                {accountError && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{accountError}</p>}
                <Button type="submit" disabled={createAccount.isPending}>إضافة</Button>
              </form>
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>دليل الحسابات ({accountsPageQuery.data?.total ?? 0})</CardTitle>
          </CardHeader>
          <CardBody className="max-h-80 overflow-y-auto p-0">
            <Table>
              <THead>
                <TR><TH>الكود</TH><TH>الاسم</TH><TH>النوع</TH><TH>الحالة</TH></TR>
              </THead>
              <TBody>
                {(accountsPageQuery.data?.items ?? []).map((a) => (
                  <TR key={a.id}>
                    <TD className="font-mono">{a.code}</TD>
                    <TD className="font-semibold text-slate-900">{a.name}</TD>
                    <TD>{ACCOUNT_TYPE_LABELS[a.accountType] ?? a.accountType}</TD>
                    <TD><Badge tone={a.isActive ? "success" : "neutral"}>{a.isActive ? "فعّال" : "معطّل"}</Badge></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            {accountsPageQuery.data && (
              <Pagination total={accountsPageQuery.data.total} limit={accountsPageQuery.data.limit} offset={accountsPageQuery.data.offset} onPageChange={accountsList.setPage} isFetching={accountsPageQuery.isFetching} />
            )}
          </CardBody>
        </Card>
      </div>

      {canCreateEntry && !isGroupView && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle>قيد يدوي جديد</CardTitle>
          </CardHeader>
          <CardBody>
            <p className="mb-4 text-sm text-slate-500">
              القيد بيتسجّل مسودة (DRAFT) الأول - لازم يترحّل بعد كده من جدول "القيود اليومية" تحت (صلاحية منفصلة) قبل ما يظهر في التقارير المحاسبية.
            </p>
            <form onSubmit={(e: FormEvent) => { e.preventDefault(); createEntry.mutate(); }} className="space-y-4">
              <Field label="البيان (اختياري)">
                <Input value={entryDescription} onChange={(e) => setEntryDescription(e.target.value)} />
              </Field>

              <div className="space-y-2">
                {lines.map((line, i) => (
                  <div key={i} className="grid grid-cols-1 gap-2 sm:grid-cols-[2fr_1fr_1fr]">
                    <Select required value={line.accountId} onChange={(e) => updateLine(i, { accountId: e.target.value })}>
                      <option value="">اختر حساب</option>
                      {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}
                    </Select>
                    <Input type="number" placeholder="مدين" value={line.debit} onChange={(e) => updateLine(i, { debit: e.target.value, credit: e.target.value ? "" : line.credit })} />
                    <Input type="number" placeholder="دائن" value={line.credit} onChange={(e) => updateLine(i, { credit: e.target.value, debit: e.target.value ? "" : line.debit })} />
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <Button type="button" variant="secondary" size="sm" onClick={() => setLines((prev) => [...prev, { accountId: "", debit: "", credit: "" }])}>
                  + سطر
                </Button>
                <span className={`text-sm font-semibold ${balanced ? "text-slate-600" : "text-red-600"}`}>
                  مدين: {totalDebit} | دائن: {totalCredit} {!balanced && "(غير متزن)"}
                </span>
              </div>

              {entryError && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{entryError}</p>}

              <Button type="submit" disabled={createEntry.isPending || !balanced || totalDebit === 0}>
                تسجيل القيد
              </Button>
            </form>
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>القيود اليومية ({entriesQuery.data?.total ?? 0})</CardTitle>
        </CardHeader>
        <CardBody className="p-0">
          <ListFilters
            state={entriesList}
            search={{ placeholder: "رقم القيد أو البيان" }}
            dateRange
            selects={[
              { name: "status", label: "الحالة", options: [{ value: "DRAFT", label: "مسودة" }, { value: "POSTED", label: "مرحّل" }, { value: "REVERSED", label: "معكوس" }] },
              { name: "sourceType", label: "المصدر", options: [{ value: "manual", label: "يدوي" }, { value: "order_sale", label: "مبيعات" }, { value: "purchase", label: "مشتريات (استلام بضاعة)" }, { value: "goods_receipt", label: "استلام بضاعة (فاتورة)" }, { value: "payroll_run", label: "مرتبات" }] },
            ]}
          />
          {postError && <p className="m-4 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{postError}</p>}
          <Table>
            <THead>
              <TR><TH>رقم القيد</TH><TH>المصدر</TH><TH>البيان</TH><TH>السطور</TH><TH>الحالة</TH><TH>إجراء</TH></TR>
            </THead>
            <TBody>
              {entries.map((entry) => {
                const meta = STATUS_META[entry.status] ?? { label: entry.status, tone: "neutral" as const };
                return (
                  <TR key={entry.id}>
                    <TD className="font-mono">{entry.entryNumber ?? "-"}</TD>
                    <TD>{entry.sourceType}</TD>
                    <TD>{entry.description ?? "-"}</TD>
                    <TD className="text-xs">
                      {entry.lines.map((l, i) => (
                        <div key={i}>{accountLabel(l.accountId)}: مدين {l.debit} / دائن {l.credit}</div>
                      ))}
                    </TD>
                    <TD><Badge tone={meta.tone}>{meta.label}</Badge></TD>
                    <TD>
                      {entry.status === "DRAFT" && canPostEntry && (
                        <Button size="sm" onClick={() => postEntry.mutate(entry.id)} disabled={postEntry.isPending}>
                          ترحيل
                        </Button>
                      )}
                      {entry.status === "POSTED" && canManage && (
                        <Button size="sm" variant="secondary" onClick={() => reverseEntry.mutate(entry.id)} disabled={reverseEntry.isPending}>
                          عكس القيد
                        </Button>
                      )}
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
          {entries.length === 0 && !entriesQuery.isLoading && <EmptyState>مفيش قيود بالفلاتر دي</EmptyState>}
          <Pagination
            total={entriesQuery.data?.total ?? 0}
            limit={entriesList.limit}
            offset={entriesList.offset}
            onPageChange={entriesList.setPage}
            isFetching={entriesQuery.isFetching}
          />
        </CardBody>
      </Card>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>إقفال الفترات المحاسبية</CardTitle>
        </CardHeader>
        <CardBody className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="السنة">
              <Input type="number" value={closeYear} onChange={(e) => setCloseYear(Number(e.target.value) || closeYear)} className="max-w-[140px]" />
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {MONTH_LABELS.map((label, i) => {
              const month = i + 1;
              const period = periodsByMonth.get(month);
              const isClosed = period?.status === "CLOSED";
              return (
                <div key={month} className={`rounded-lg border p-3 text-center ${isClosed ? "border-emerald-200 bg-emerald-50" : "border-slate-200"}`}>
                  <p className="text-sm font-semibold text-slate-800">{label}</p>
                  <p className={`mt-1 text-xs ${isClosed ? "text-emerald-700" : "text-slate-400"}`}>{isClosed ? "مقفول" : "مفتوح"}</p>
                  {!isClosed && canClosePeriod && (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="mt-2 w-full"
                      onClick={() => closePeriodMutation.mutate(month)}
                      disabled={closePeriodMutation.isPending}
                    >
                      قفل الشهر
                    </Button>
                  )}
                </div>
              );
            })}
          </div>

          <div className="border-t border-slate-100 pt-4">
            {yearAlreadyClosed ? (
              <p className="text-sm font-semibold text-emerald-700">
                سنة {closeYear} مقفولة بالفعل - صافي الربح: {fiscalYearClosingsQuery.data?.find((c) => c.year === closeYear)?.netIncome}ج
              </p>
            ) : canCloseYear && !isGroupView && (
              <>
                <Button onClick={() => closeFiscalYearMutation.mutate()} disabled={closeFiscalYearMutation.isPending || !allMonthsClosed}>
                  قفل السنة المالية {closeYear}
                </Button>
                {!allMonthsClosed && <p className="mt-2 text-xs text-amber-600">لازم كل شهور السنة تتقفل الأول</p>}
              </>
            )}
          </div>

          {closeError && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{closeError}</p>}

          {(fiscalYearClosingsPageQuery.data?.total ?? 0) > 0 && (
            <div className="border-t border-slate-100 pt-4">
              <p className="mb-2 text-xs font-semibold text-slate-500">سنوات مقفولة سابقًا</p>
              <Table>
                <THead><TR><TH>السنة</TH><TH>صافي الربح</TH><TH>تاريخ القفل</TH></TR></THead>
                <TBody>
                  {(fiscalYearClosingsPageQuery.data?.items ?? []).map((c) => (
                    <TR key={c.id}>
                      <TD>{c.year}</TD>
                      <TD className="font-bold text-slate-900">{c.netIncome}ج</TD>
                      <TD>{new Date(c.closedAt).toLocaleDateString("ar-EG")}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              {fiscalYearClosingsPageQuery.data && (
                <Pagination total={fiscalYearClosingsPageQuery.data.total} limit={fiscalYearClosingsPageQuery.data.limit} offset={fiscalYearClosingsPageQuery.data.offset} onPageChange={fiscalYearClosingsList.setPage} isFetching={fiscalYearClosingsPageQuery.isFetching} />
              )}
            </div>
          )}
        </CardBody>
      </Card>

      {companyId && (
        <div className="mt-6 grid grid-cols-1 gap-6">
          <PostingAccountsPanel companyId={companyId} accounts={accounts} canEdit={canEditCompanies} />
          {canEditCompanies && <CompanySettingsPanel companyId={companyId} />}
        </div>
      )}
    </div>
  );
}
