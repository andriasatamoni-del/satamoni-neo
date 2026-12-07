import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest, ApiError } from "../../shared/api/client";
import { withCompany } from "../../shared/company/CompanyContext";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Button } from "../../shared/ui/Button";
import { Field, Input, Select, Textarea } from "../../shared/ui/Field";
import { Badge } from "../../shared/ui/Badge";
import { FormDialog } from "../../shared/ui/FormDialog";

export interface ChartAccount {
  id: string;
  code: string;
  name: string;
  nameEn?: string | null;
  accountType: string;
  normalBalance?: "DEBIT" | "CREDIT" | null;
  isPostable?: boolean;
  parentAccountId?: string | null;
  companyId?: string | null;
  isActive: boolean;
  description?: string | null;
  increasesWhen?: string | null;
  decreasesWhen?: string | null;
  example?: string | null;
}

interface TrialBalanceRow { accountId: string; balance: number }
interface TrialBalanceResult { rows: TrialBalanceRow[] }

export const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  ASSET: "أصول", LIABILITY: "التزامات", EQUITY: "حقوق ملكية", REVENUE: "إيرادات", COGS: "تكلفة المبيعات", EXPENSE: "مصروفات",
};
const ACCOUNT_TYPES = Object.keys(ACCOUNT_TYPE_LABELS);

const fmt = (n: number) => n.toLocaleString("ar-EG", { maximumFractionDigits: 2 });

function statementOf(account: ChartAccount): string {
  return ["ASSET", "LIABILITY", "EQUITY"].includes(account.accountType) ? "الميزانية (المركز المالي)" : "قائمة الدخل";
}

/** Suggests the next free child code under `parent`, following the sibling pattern (e.g. 1.1.2.01 → 1.1.2.02). */
export function suggestChildCode(parent: ChartAccount | null, accounts: ChartAccount[]): string {
  if (!parent) return "";
  const children = accounts.filter((a) => a.parentAccountId === parent.id).map((a) => a.code);
  const prefix = `${parent.code}.`;
  const suffixes = children.filter((c) => c.startsWith(prefix)).map((c) => c.slice(prefix.length)).filter((s) => /^\d+$/.test(s));
  if (suffixes.length === 0) return `${prefix}${parent.code.split(".").length >= 4 ? "01" : "1"}`;
  const width = Math.max(...suffixes.map((s) => s.length));
  const next = Math.max(...suffixes.map(Number)) + 1;
  return `${prefix}${String(next).padStart(width, "0")}`;
}

type GuideForm = { name: string; nameEn: string; description: string; increasesWhen: string; decreasesWhen: string; example: string };
const emptyGuide: GuideForm = { name: "", nameEn: "", description: "", increasesWhen: "", decreasesWhen: "", example: "" };

function GuideFields({ form, setForm }: { form: GuideForm; setForm: (f: GuideForm) => void }) {
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="اسم الحساب">
          <Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="الاسم بالإنجليزي (اختياري)">
          <Input dir="ltr" value={form.nameEn} onChange={(e) => setForm({ ...form, nameEn: e.target.value })} />
        </Field>
      </div>
      <Field label="شرح الحساب">
        <Textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="بيزيد لما">
          <Textarea rows={2} value={form.increasesWhen} onChange={(e) => setForm({ ...form, increasesWhen: e.target.value })} />
        </Field>
        <Field label="بيقل لما">
          <Textarea rows={2} value={form.decreasesWhen} onChange={(e) => setForm({ ...form, decreasesWhen: e.target.value })} />
        </Field>
      </div>
      <Field label="مثال">
        <Textarea rows={2} value={form.example} onChange={(e) => setForm({ ...form, example: e.target.value })} />
      </Field>
    </>
  );
}

function guidePayload(form: GuideForm) {
  return {
    name: form.name.trim(),
    nameEn: form.nameEn.trim() || undefined,
    description: form.description.trim() || undefined,
    increasesWhen: form.increasesWhen.trim() || undefined,
    decreasesWhen: form.decreasesWhen.trim() || undefined,
    example: form.example.trim() || undefined,
  };
}

export function ChartOfAccountsTree({
  accounts,
  companyId,
  canManage,
  isGroupView,
}: {
  accounts: ChartAccount[];
  companyId: string | null;
  canManage: boolean;
  isGroupView: boolean;
}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);

  const today = new Date().toISOString().slice(0, 10);
  const balancesQuery = useQuery({
    queryKey: ["accounting", "reports", "trial-balance", today, companyId],
    queryFn: () => apiRequest<TrialBalanceResult>(withCompany(`/accounting/reports/trial-balance?asOf=${today}`, companyId)),
    enabled: !isGroupView,
  });

  const { byId, childrenOf, roots } = useMemo(() => {
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const childrenOf = new Map<string, ChartAccount[]>();
    const roots: ChartAccount[] = [];
    for (const a of accounts) {
      if (a.parentAccountId && byId.has(a.parentAccountId)) {
        const list = childrenOf.get(a.parentAccountId) ?? [];
        list.push(a);
        childrenOf.set(a.parentAccountId, list);
      } else roots.push(a);
    }
    const byCode = (x: ChartAccount, y: ChartAccount) => x.code.localeCompare(y.code, "en", { numeric: true });
    roots.sort(byCode);
    childrenOf.forEach((list) => list.sort(byCode));
    return { byId, childrenOf, roots };
  }, [accounts]);

  const rolledUp = useMemo(() => {
    const own = new Map((balancesQuery.data?.rows ?? []).map((r) => [r.accountId, r.balance]));
    const totals = new Map<string, number>();
    const visit = (a: ChartAccount): number => {
      let sum = own.get(a.id) ?? 0;
      for (const c of childrenOf.get(a.id) ?? []) sum += visit(c);
      totals.set(a.id, sum);
      return sum;
    };
    roots.forEach(visit);
    return totals;
  }, [balancesQuery.data, childrenOf, roots]);

  const term = search.trim().toLowerCase();
  const visibleIds = useMemo(() => {
    if (!term) return null;
    const ids = new Set<string>();
    for (const a of accounts) {
      const hay = `${a.code} ${a.name} ${a.nameEn ?? ""}`.toLowerCase();
      if (!hay.includes(term)) continue;
      let cur: ChartAccount | undefined = a;
      while (cur) {
        ids.add(cur.id);
        cur = cur.parentAccountId ? byId.get(cur.parentAccountId) : undefined;
      }
    }
    return ids;
  }, [term, accounts, byId]);

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const selected = selectedId ? byId.get(selectedId) ?? null : null;

  // ---- add / edit dialogs
  const [addParentId, setAddParentId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addCode, setAddCode] = useState("");
  const [addPostable, setAddPostable] = useState(true);
  const [addType, setAddType] = useState("ASSET");
  const [addForm, setAddForm] = useState<GuideForm>(emptyGuide);
  const [addError, setAddError] = useState<string | null>(null);
  const headings = accounts.filter((a) => !a.isPostable).sort((x, y) => x.code.localeCompare(y.code, "en", { numeric: true }));

  function openAdd(parentId: string | null) {
    const parent = parentId ? byId.get(parentId) ?? null : null;
    setAddParentId(parentId);
    setAddCode(suggestChildCode(parent, accounts));
    setAddType(parent?.accountType ?? "ASSET");
    setAddPostable(true);
    setAddForm(emptyGuide);
    setAddError(null);
    setAddOpen(true);
  }

  const createAccount = useMutation({
    mutationFn: () =>
      apiRequest<ChartAccount>("/accounting/accounts", {
        method: "POST",
        body: {
          ...guidePayload(addForm),
          code: addCode.trim(),
          accountType: addType,
          parentAccountId: addParentId ?? undefined,
          isPostable: addPostable,
          companyId: companyId ?? undefined,
        },
      }),
    onSuccess: (created) => {
      setAddOpen(false);
      if (addParentId) setExpanded((prev) => new Set(prev).add(addParentId));
      if (created?.id) setSelectedId(created.id);
      queryClient.invalidateQueries({ queryKey: ["accounting", "accounts"] });
    },
    onError: (err) => setAddError(err instanceof ApiError ? err.message : "حصل خطأ غير متوقع"),
  });

  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState<GuideForm>(emptyGuide);
  const [editError, setEditError] = useState<string | null>(null);
  function openEdit(a: ChartAccount) {
    setEditForm({
      name: a.name,
      nameEn: a.nameEn ?? "",
      description: a.description ?? "",
      increasesWhen: a.increasesWhen ?? "",
      decreasesWhen: a.decreasesWhen ?? "",
      example: a.example ?? "",
    });
    setEditError(null);
    setEditOpen(true);
  }
  const updateAccount = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiRequest(`/accounting/accounts/${selectedId}`, { method: "PATCH", body }),
    onSuccess: () => {
      setEditOpen(false);
      queryClient.invalidateQueries({ queryKey: ["accounting", "accounts"] });
    },
    onError: (err) => setEditError(err instanceof ApiError ? err.message : "حصل خطأ غير متوقع"),
  });

  function renderNode(a: ChartAccount, depth: number) {
    if (visibleIds && !visibleIds.has(a.id)) return null;
    if (!a.isActive && !showInactive) return null;
    const kids = childrenOf.get(a.id) ?? [];
    const open = visibleIds ? true : expanded.has(a.id);
    const balance = rolledUp.get(a.id) ?? 0;
    return (
      <li key={a.id}>
        <div
          className={`flex cursor-pointer items-center gap-2 rounded-md py-1.5 pe-2 text-sm hover:bg-slate-50 ${selectedId === a.id ? "bg-brand-50" : ""} ${a.isActive ? "" : "opacity-50"}`}
          style={{ paddingInlineStart: `${depth * 18 + 4}px` }}
          onClick={() => setSelectedId(a.id)}
          data-testid={`coa-node-${a.code}`}
        >
          <button
            type="button"
            className="w-5 shrink-0 text-slate-400"
            onClick={(e) => { e.stopPropagation(); if (kids.length) toggle(a.id); }}
            aria-label={open ? "طي" : "فتح"}
          >
            {kids.length ? (open ? "▾" : "◂") : "·"}
          </button>
          <span className="w-24 shrink-0 font-mono text-xs text-slate-500" dir="ltr">{a.code}</span>
          <span className={`min-w-0 flex-1 truncate ${a.isPostable ? "text-slate-800" : "font-bold text-slate-900"}`}>{a.name}</span>
          {!isGroupView && balance !== 0 && (
            <span className={`shrink-0 font-mono text-xs ${balance < 0 ? "text-red-600" : "text-slate-600"}`}>{fmt(balance)}</span>
          )}
        </div>
        {open && kids.length > 0 && <ul>{kids.map((k) => renderNode(k, depth + 1))}</ul>}
      </li>
    );
  }

  const allExpandable = accounts.filter((a) => (childrenOf.get(a.id) ?? []).length > 0).map((a) => a.id);

  return (
    <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-5">
      <Card className="lg:col-span-3">
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle>شجرة الحسابات ({accounts.length})</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setExpanded(new Set(allExpandable))}>فتح الكل</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setExpanded(new Set())}>طي الكل</Button>
            {canManage && !isGroupView && (
              <Button type="button" size="sm" onClick={() => openAdd(selected && !selected.isPostable ? selected.id : null)}>+ حساب جديد</Button>
            )}
          </div>
        </CardHeader>
        <CardBody>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <Input
              className="max-w-xs"
              placeholder="دوّر بالكود أو الاسم..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-testid="coa-search"
            />
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
              إظهار الحسابات المعطّلة
            </label>
            {!isGroupView && <span className="text-xs text-slate-400">الأرصدة لحد النهارده (مجمّعة لكل حساب تجميعي)</span>}
          </div>
          {accounts.length === 0 ? (
            <p className="text-sm text-slate-400">مفيش حسابات لسه</p>
          ) : (
            <ul className="max-h-[32rem] overflow-y-auto">{roots.map((r) => renderNode(r, 0))}</ul>
          )}
        </CardBody>
      </Card>

      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>تفاصيل الحساب</CardTitle>
        </CardHeader>
        <CardBody>
          {!selected ? (
            <p className="text-sm text-slate-400">اختار حساب من الشجرة عشان تشوف شرحه: بيزيد إمتى، بيقل إمتى، ومثال عليه.</p>
          ) : (
            <div className="space-y-3 text-sm" data-testid="coa-details">
              <div>
                <p className="font-mono text-xs text-slate-500" dir="ltr">{selected.code}</p>
                <p className="text-base font-bold text-slate-900">{selected.name}</p>
                {selected.nameEn && <p className="text-xs text-slate-500" dir="ltr">{selected.nameEn}</p>}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Badge tone="info">{ACCOUNT_TYPE_LABELS[selected.accountType] ?? selected.accountType}</Badge>
                <Badge tone={selected.isPostable ? "success" : "brand"}>{selected.isPostable ? "تفصيلي (بيتقيّد عليه)" : "تجميعي (عنوان)"}</Badge>
                {selected.normalBalance && <Badge tone="neutral">طبيعته {selected.normalBalance === "DEBIT" ? "مدين" : "دائن"}</Badge>}
                <Badge tone="neutral">{statementOf(selected)}</Badge>
                {!selected.isActive && <Badge tone="danger">معطّل</Badge>}
              </div>
              {selected.parentAccountId && byId.get(selected.parentAccountId) && (
                <p className="text-xs text-slate-500">
                  تحت: {byId.get(selected.parentAccountId)!.code} - {byId.get(selected.parentAccountId)!.name}
                </p>
              )}
              {!isGroupView && (
                <p className="font-semibold text-slate-700">الرصيد الحالي: {fmt(rolledUp.get(selected.id) ?? 0)} ج.م</p>
              )}
              <GuideBlock title="الحساب ده إيه" text={selected.description} />
              <GuideBlock title="بيزيد لما" text={selected.increasesWhen} />
              <GuideBlock title="بيقل لما" text={selected.decreasesWhen} />
              <GuideBlock title="مثال" text={selected.example} />
              {canManage && !isGroupView && (
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button type="button" size="sm" variant="secondary" onClick={() => openEdit(selected)}>تعديل الاسم والشرح</Button>
                  {!selected.isPostable && (
                    <Button type="button" size="sm" variant="secondary" onClick={() => openAdd(selected.id)}>+ حساب فرعي تحته</Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={updateAccount.isPending}
                    onClick={() => updateAccount.mutate({ isActive: !selected.isActive })}
                  >
                    {selected.isActive ? "تعطيل الحساب" : "تفعيل الحساب"}
                  </Button>
                </div>
              )}
              {!editOpen && editError && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{editError}</p>}
            </div>
          )}
        </CardBody>
      </Card>

      {addOpen && (
        <FormDialog
          title="إضافة حساب لدليل الحسابات"
          submitLabel="إضافة"
          isSubmitting={createAccount.isPending}
          error={addError}
          onSubmit={() => createAccount.mutate()}
          onClose={() => setAddOpen(false)}
        >
          <Field label="تحت الحساب التجميعي">
            <Select
              value={addParentId ?? ""}
              onChange={(e) => {
                const id = e.target.value || null;
                const parent = id ? byId.get(id) ?? null : null;
                setAddParentId(id);
                setAddCode(suggestChildCode(parent, accounts));
                if (parent) setAddType(parent.accountType);
              }}
            >
              <option value="">(حساب رئيسي - من غير أب)</option>
              {headings.map((h) => (
                <option key={h.id} value={h.id}>{h.code} - {h.name}</option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="الكود">
              <Input required dir="ltr" value={addCode} onChange={(e) => setAddCode(e.target.value)} />
            </Field>
            <Field label="النوع">
              <Select value={addType} disabled={!!addParentId} onChange={(e) => setAddType(e.target.value)}>
                {ACCOUNT_TYPES.map((t) => <option key={t} value={t}>{ACCOUNT_TYPE_LABELS[t]}</option>)}
              </Select>
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={addPostable} onChange={(e) => setAddPostable(e.target.checked)} />
            حساب تفصيلي (بيتقيّد عليه). شيل العلامة لو ده عنوان هيبقى تحته حسابات.
          </label>
          <GuideFields form={addForm} setForm={setAddForm} />
        </FormDialog>
      )}

      {editOpen && selected && (
        <FormDialog
          title={`تعديل ${selected.code}`}
          submitLabel="حفظ"
          isSubmitting={updateAccount.isPending}
          error={editError}
          onSubmit={() => {
            const p = guidePayload(editForm);
            updateAccount.mutate({
              ...p,
              nameEn: editForm.nameEn.trim(),
              description: editForm.description.trim(),
              increasesWhen: editForm.increasesWhen.trim(),
              decreasesWhen: editForm.decreasesWhen.trim(),
              example: editForm.example.trim(),
            });
          }}
          onClose={() => setEditOpen(false)}
        >
          <GuideFields form={editForm} setForm={setEditForm} />
        </FormDialog>
      )}
    </div>
  );
}

function GuideBlock({ title, text }: { title: string; text?: string | null }) {
  if (!text) return null;
  return (
    <div>
      <p className="text-xs font-semibold text-slate-500">{title}</p>
      <p className="whitespace-pre-line text-slate-800">{text}</p>
    </div>
  );
}
