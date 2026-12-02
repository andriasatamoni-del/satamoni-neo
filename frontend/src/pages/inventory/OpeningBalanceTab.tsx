import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "../../shared/api/client";
import { downloadTabularTemplate, previewTabularImport } from "../../shared/api/tabular";
import { useAuth, useCan } from "../../shared/auth/AuthContext";
import { useBranchOptions } from "../../shared/auth/useBranchOptions";
import { PERMISSION } from "../../shared/auth/permissions";
import { Badge, type Tone } from "../../shared/ui/Badge";
import { Button } from "../../shared/ui/Button";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { Field, Input, Select, Textarea } from "../../shared/ui/Field";
import { FormDialog } from "../../shared/ui/FormDialog";
import { EmptyState, TBody, TD, TH, THead, TR, Table } from "../../shared/ui/Table";
import {
  ITEM_TYPES,
  errorMessage,
  formatMoney,
  formatQuantity,
  itemTypeLabel,
  type Branch,
  type InventoryItem,
  type OpeningBalanceDocument,
  type OpeningBalancePreview,
  type OpeningBalanceStatus,
  type OpeningBalanceSummary,
  type PostedOpeningBalanceItem,
} from "./types";

const PATH = "/inventory/opening-balances";

const STATUS_LABELS: Record<OpeningBalanceStatus, { label: string; tone: Tone }> = {
  DRAFT: { label: "مسودة", tone: "warning" },
  POSTED: { label: "مترحّل", tone: "success" },
  REVERSED: { label: "معكوس", tone: "neutral" },
};

interface Entry {
  quantity: string;
  unitCost: string;
}

interface LinePayload {
  inventoryItemId: string;
  quantity: number;
  unitCost: number;
}

function todayCairo(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function parseNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : NaN;
}

function effectiveCost(entry: Entry, item: InventoryItem): number | null {
  const typed = parseNumber(entry.unitCost);
  if (typed !== null) return typed;
  return item.unitCost === null ? null : Number(item.unitCost);
}

function buildLines(entries: Record<string, Entry>, items: InventoryItem[]): { lines: LinePayload[]; problem: string | null } {
  const lines: LinePayload[] = [];
  for (const item of items) {
    const entry = entries[item.id];
    if (!entry) continue;
    const quantity = parseNumber(entry.quantity);
    if (quantity === null) continue;
    const unitCost = effectiveCost(entry, item);
    if (Number.isNaN(quantity) || quantity < 0) return { lines, problem: `الكمية في صنف "${item.name}" لازم تكون رقم صفر أو أكتر` };
    if (unitCost === null) return { lines, problem: `اكتب تكلفة الوحدة لصنف "${item.name}"` };
    if (Number.isNaN(unitCost) || unitCost < 0) return { lines, problem: `تكلفة الوحدة في صنف "${item.name}" لازم تكون رقم صفر أو أكتر` };
    lines.push({ inventoryItemId: item.id, quantity, unitCost });
  }
  return { lines, problem: null };
}

export function OpeningBalanceTab() {
  const { user } = useAuth();
  const can = useCan();
  const canReverse = can(PERMISSION.INVENTORY_OPENING_BALANCE_REVERSE);
  const canEnter = can(PERMISSION.INVENTORY_OPENING_BALANCE);
  const queryClient = useQueryClient();
  const { branches } = useBranchOptions<Branch>();
  const [chosenBranchId, setChosenBranchId] = useState("");
  const branchId = chosenBranchId || user?.branchId || branches[0]?.id || "";

  const [draftId, setDraftId] = useState<string | null>(null);
  const [balanceDate, setBalanceDate] = useState(todayCairo());
  const [notes, setNotes] = useState("");
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [search, setSearch] = useState("");
  const [itemType, setItemType] = useState("");
  const [onlyFilled, setOnlyFilled] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [preview, setPreview] = useState<OpeningBalancePreview | null>(null);
  const [reversing, setReversing] = useState<OpeningBalanceSummary | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const itemsQuery = useQuery({
    queryKey: ["inventory", "items", "all-active"],
    queryFn: () => apiRequest<InventoryItem[]>("/inventory/items"),
  });
  const postedQuery = useQuery({
    queryKey: ["inventory", "opening-balances", "posted-items", branchId],
    queryFn: () => apiRequest<PostedOpeningBalanceItem[]>(`${PATH}/posted-items?branchId=${branchId}`),
    enabled: !!branchId,
  });
  const documentsQuery = useQuery({
    queryKey: ["inventory", "opening-balances", "list", branchId],
    queryFn: () => apiRequest<OpeningBalanceSummary[]>(`${PATH}?branchId=${branchId}`),
    enabled: !!branchId,
  });

  const items = itemsQuery.data ?? [];
  const posted = useMemo(() => new Map((postedQuery.data ?? []).map((p) => [p.inventoryItemId, p])), [postedQuery.data]);
  const documents = documentsQuery.data ?? [];
  const drafts = documents.filter((d) => d.status === "DRAFT");

  const visibleItems = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return items.filter((item) => {
      if (itemType && item.itemType !== itemType) return false;
      if (needle && !item.name.toLowerCase().includes(needle)) return false;
      if (onlyFilled && !(entries[item.id]?.quantity ?? "").trim()) return false;
      return true;
    });
  }, [items, search, itemType, onlyFilled, entries]);

  const totals = useMemo(() => {
    let value = 0;
    let count = 0;
    for (const item of items) {
      const entry = entries[item.id];
      const quantity = entry ? parseNumber(entry.quantity) : null;
      if (quantity === null || Number.isNaN(quantity)) continue;
      count++;
      const cost = effectiveCost(entry, item);
      if (cost !== null && !Number.isNaN(cost)) value += quantity * cost;
    }
    return { value, count };
  }, [entries, items]);

  function resetForm() {
    setDraftId(null);
    setEntries({});
    setNotes("");
    setBalanceDate(todayCairo());
    setPreview(null);
  }

  function changeBranch(id: string) {
    setChosenBranchId(id);
    resetForm();
    setMessage(null);
  }

  function setEntry(itemId: string, field: keyof Entry, value: string) {
    setEntries((prev) => ({ ...prev, [itemId]: { ...(prev[itemId] ?? { quantity: "", unitCost: "" }), [field]: value } }));
  }

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ["inventory", "opening-balances"] });
    queryClient.invalidateQueries({ queryKey: ["inventory", "branch-stock"] });
    queryClient.invalidateQueries({ queryKey: ["inventory", "items"] });
  }

  async function saveDraft(lines: LinePayload[]): Promise<OpeningBalanceDocument> {
    const body = { balanceDate, notes: notes.trim() || undefined, lines };
    if (draftId) return apiRequest<OpeningBalanceDocument>(`${PATH}/${draftId}`, { method: "PUT", body });
    return apiRequest<OpeningBalanceDocument>(PATH, { method: "POST", body: { ...body, branchId } });
  }

  const save = useMutation({
    mutationFn: async (mode: "draft" | "post") => {
      const { lines, problem } = buildLines(entries, items);
      if (problem) throw new Error(problem);
      if (lines.length === 0) throw new Error("اكتب كمية صنف واحد على الأقل");
      const document = await saveDraft(lines);
      setDraftId(document.id);
      if (mode === "draft") return { mode, document };
      const postedDocument = await apiRequest<OpeningBalanceDocument>(`${PATH}/${document.id}/post`, { method: "POST" });
      return { mode, document: postedDocument };
    },
    onSuccess: ({ mode, document }) => {
      refresh();
      if (mode === "post") {
        resetForm();
        setMessage({ tone: "success", text: `اترحّل رصيد أول المدة بقيمة ${formatMoney(document.totalValue)} جنيه` });
      } else {
        setMessage({ tone: "success", text: "اتحفظت المسودة - تقدر تكمّلها وترحّلها بعدين" });
      }
    },
    onError: (err) => setMessage({ tone: "error", text: errorMessage(err) }),
  });

  const loadDraft = useMutation({
    mutationFn: (id: string) => apiRequest<OpeningBalanceDocument>(`${PATH}/${id}`),
    onSuccess: (document) => {
      setDraftId(document.id);
      setBalanceDate(document.balanceDate.slice(0, 10));
      setNotes(document.notes ?? "");
      setEntries(Object.fromEntries(document.lines.map((l) => [l.inventoryItemId, { quantity: String(l.quantity), unitCost: String(l.unitCost) }])));
      setMessage(null);
    },
    onError: (err) => setMessage({ tone: "error", text: errorMessage(err) }),
  });

  const deleteDraft = useMutation({
    mutationFn: (id: string) => apiRequest<void>(`${PATH}/${id}`, { method: "DELETE" }),
    onSuccess: (_result, id) => {
      if (id === draftId) resetForm();
      refresh();
    },
    onError: (err) => setMessage({ tone: "error", text: errorMessage(err) }),
  });

  const reverse = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiRequest<OpeningBalanceDocument>(`${PATH}/${id}/reverse`, { method: "POST", body: { reason } }),
    onSuccess: () => {
      setReversing(null);
      setReverseReason("");
      refresh();
      setMessage({ tone: "success", text: "اتعكس المستند ورجع الرصيد زي ما كان" });
    },
  });

  const importPreview = useMutation({
    mutationFn: (file: File) => previewTabularImport<OpeningBalancePreview>(PATH, file, { branchId }),
    onSuccess: (result) => setPreview(result),
    onError: (err) => setMessage({ tone: "error", text: errorMessage(err) }),
  });

  function applyPreview() {
    if (!preview) return;
    setEntries((prev) => {
      const next = { ...prev };
      for (const line of preview.lines) next[line.inventoryItemId] = { quantity: String(line.quantity), unitCost: String(line.unitCost) };
      return next;
    });
    setMessage({ tone: "success", text: `اتنقل ${preview.lines.length} صنف من الملف للجدول - راجعهم واحفظ أو رحّل` });
    setPreview(null);
  }

  function confirmPost() {
    if (window.confirm(`هيترحّل رصيد أول المدة لـ ${totals.count} صنف بقيمة ${formatMoney(totals.value)} جنيه. بعد الترحيل مش هينفع يتعدّل غير بعكسه. تكمّل؟`)) {
      save.mutate("post");
    }
  }

  const busy = save.isPending || loadDraft.isPending;

  return (
    <div className="mt-6 space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>رصيد أول المدة</CardTitle>
        </CardHeader>
        <CardBody className="space-y-4">
          <p className="text-sm text-slate-600">
            سجّل الكميات الموجودة فعليًا في كل مكان (فرع أو مخزن) وتكلفة الوحدة قبل التشغيل على السيستم. كل صنف بيتسجّله رصيد أول مدة مرة واحدة بس في كل مكان.
          </p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="المكان (فرع أو مخزن)">
              <Select aria-label="المكان" value={branchId} onChange={(e) => changeBranch(e.target.value)}>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label="تاريخ الرصيد">
              <Input aria-label="تاريخ الرصيد" type="date" value={balanceDate} onChange={(e) => setBalanceDate(e.target.value)} />
            </Field>
            <Field label="ملاحظات">
              <Input aria-label="ملاحظات" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
            <Field label="مسودة محفوظة">
              <Select
                aria-label="مسودة محفوظة"
                value={draftId ?? ""}
                onChange={(e) => (e.target.value ? loadDraft.mutate(e.target.value) : resetForm())}
              >
                <option value="">مستند جديد</option>
                {drafts.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.balanceDate.slice(0, 10)} - {d.lineCount} صنف - {formatMoney(d.totalValue)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {canEnter && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 p-3 text-sm">
              <span className="text-slate-600">استيراد من ملف (كود الصنف أو اسمه، الكمية، تكلفة الوحدة):</span>
              <Button type="button" size="sm" variant="secondary" onClick={() => void downloadTabularTemplate(PATH, "xlsx").catch((err) => setMessage({ tone: "error", text: errorMessage(err) }))}>
                تحميل النموذج (Excel)
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => void downloadTabularTemplate(PATH, "csv").catch((err) => setMessage({ tone: "error", text: errorMessage(err) }))}>
                تحميل النموذج (CSV)
              </Button>
              <Button type="button" size="sm" variant="secondary" disabled={!branchId || importPreview.isPending} onClick={() => fileInput.current?.click()}>
                {importPreview.isPending ? "بيقرا الملف..." : "رفع ملف"}
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept=".xlsx,.csv"
                className="hidden"
                data-testid="opening-balance-file"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) importPreview.mutate(file);
                  e.target.value = "";
                }}
              />
            </div>
          )}

          {preview && (
            <div className="space-y-3 rounded-lg border border-slate-200 p-3" data-testid="opening-balance-preview">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <Badge tone="success">مطابق: {preview.lines.length}</Badge>
                <Badge tone={preview.unmatched.length ? "danger" : "neutral"}>مش مطابق: {preview.unmatched.length}</Badge>
                <Badge tone="neutral">سطور من غير كمية: {preview.skippedRows}</Badge>
                <span className="font-semibold text-slate-900">القيمة: {formatMoney(preview.totalValue)} جنيه</span>
              </div>
              {preview.unmatched.length > 0 && (
                <Table>
                  <THead>
                    <TR><TH>السطر</TH><TH>الكود / الاسم</TH><TH>الكمية</TH><TH>السبب</TH></TR>
                  </THead>
                  <TBody>
                    {preview.unmatched.map((u) => (
                      <TR key={`${u.row}-${u.reason}`}>
                        <TD>{u.row}</TD>
                        <TD>{u.name || u.code || "-"}</TD>
                        <TD>{u.quantity ?? "-"}</TD>
                        <TD className="text-red-700">{u.reason}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              )}
              <p className="text-xs text-slate-500">السطور اللي مش مطابقة مش هتتنقل - صلّحها في الملف وارفعه تاني، أو اكتبها في الجدول بإيدك.</p>
              <div className="flex gap-2">
                <Button type="button" size="sm" disabled={preview.lines.length === 0} onClick={applyPreview}>نقل المطابق للجدول</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setPreview(null)}>إلغاء</Button>
              </div>
            </div>
          )}

          {message && (
            <p role="status" className={`rounded-lg p-3 text-sm ${message.tone === "success" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
              {message.text}
            </p>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>الأصناف ({visibleItems.length})</CardTitle>
        </CardHeader>
        <CardBody className="p-0">
          <div className="flex flex-wrap items-end gap-3 p-4">
            <Field label="بحث">
              <Input aria-label="بحث" placeholder="اسم الصنف" value={search} onChange={(e) => setSearch(e.target.value)} />
            </Field>
            <Field label="النوع">
              <Select aria-label="النوع" value={itemType} onChange={(e) => setItemType(e.target.value)}>
                <option value="">الكل</option>
                {ITEM_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </Select>
            </Field>
            <label className="flex items-center gap-2 pb-2 text-sm text-slate-700">
              <input type="checkbox" checked={onlyFilled} onChange={(e) => setOnlyFilled(e.target.checked)} />
              المكتوب بس
            </label>
          </div>
          <Table>
            <THead>
              <TR><TH>الصنف</TH><TH>النوع</TH><TH>الوحدة</TH><TH>الكمية</TH><TH>تكلفة الوحدة</TH><TH>القيمة</TH></TR>
            </THead>
            <TBody>
              {visibleItems.map((item) => {
                const done = posted.get(item.id);
                const entry = entries[item.id] ?? { quantity: "", unitCost: "" };
                const quantity = parseNumber(entry.quantity);
                const cost = effectiveCost(entry, item);
                const value = quantity !== null && cost !== null && !Number.isNaN(quantity) && !Number.isNaN(cost) ? quantity * cost : null;
                return (
                  <TR key={item.id}>
                    <TD className="font-semibold text-slate-900">{item.name}</TD>
                    <TD><Badge tone={item.itemType === "raw" ? "neutral" : "brand"}>{itemTypeLabel(item.itemType)}</Badge></TD>
                    <TD>{item.unit}</TD>
                    {done ? (
                      <TD colSpan={3}>
                        <Badge tone="success">مترحّل: {formatQuantity(done.quantity)} × {formatMoney(done.unitCost)}</Badge>
                      </TD>
                    ) : (
                      <>
                        <TD>
                          <Input
                            aria-label={`كمية ${item.name}`}
                            inputMode="decimal"
                            className="w-28"
                            value={entry.quantity}
                            onChange={(e) => setEntry(item.id, "quantity", e.target.value)}
                          />
                        </TD>
                        <TD>
                          <Input
                            aria-label={`تكلفة ${item.name}`}
                            inputMode="decimal"
                            className="w-28"
                            placeholder={item.unitCost === null ? "" : String(item.unitCost)}
                            value={entry.unitCost}
                            onChange={(e) => setEntry(item.id, "unitCost", e.target.value)}
                          />
                        </TD>
                        <TD className="font-semibold text-slate-900">{value === null ? "" : formatMoney(value)}</TD>
                      </>
                    )}
                  </TR>
                );
              })}
            </TBody>
          </Table>
          {!itemsQuery.isLoading && visibleItems.length === 0 && <EmptyState>مفيش أصناف بالفلاتر دي</EmptyState>}
          <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white p-4">
            <div className="text-sm text-slate-700">
              <span data-testid="opening-balance-count">{totals.count}</span> صنف - الإجمالي{" "}
              <span className="font-bold text-slate-900" data-testid="opening-balance-total">{formatMoney(totals.value)}</span> جنيه
            </div>
            {canEnter && (
              <div className="flex gap-2">
                <Button type="button" variant="secondary" disabled={busy || !branchId} onClick={() => save.mutate("draft")}>
                  حفظ مسودة
                </Button>
                <Button type="button" disabled={busy || !branchId} onClick={confirmPost}>
                  ترحيل
                </Button>
              </div>
            )}
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>مستندات رصيد أول المدة</CardTitle>
        </CardHeader>
        <CardBody className="p-0">
          <Table>
            <THead>
              <TR><TH>التاريخ</TH><TH>الحالة</TH><TH>عدد الأصناف</TH><TH>القيمة</TH><TH>ملاحظات</TH><TH></TH></TR>
            </THead>
            <TBody>
              {documents.map((d) => (
                <TR key={d.id}>
                  <TD>{d.balanceDate.slice(0, 10)}</TD>
                  <TD><Badge tone={STATUS_LABELS[d.status].tone}>{STATUS_LABELS[d.status].label}</Badge></TD>
                  <TD>{d.lineCount}</TD>
                  <TD className="font-semibold">{formatMoney(d.totalValue)}</TD>
                  <TD className="text-slate-500">{d.status === "REVERSED" ? `سبب العكس: ${d.reversalReason ?? ""}` : d.notes ?? ""}</TD>
                  <TD>
                    {d.status === "DRAFT" && canEnter && (
                      <div className="flex gap-1">
                        <Button type="button" size="sm" variant="ghost" onClick={() => loadDraft.mutate(d.id)}>فتح</Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => window.confirm("تمسح المسودة دي؟") && deleteDraft.mutate(d.id)}
                        >
                          مسح
                        </Button>
                      </div>
                    )}
                    {d.status === "POSTED" && canReverse && (
                      <Button type="button" size="sm" variant="danger" onClick={() => setReversing(d)}>عكس</Button>
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          {!documentsQuery.isLoading && documents.length === 0 && <EmptyState>لسه مفيش مستندات للمكان ده</EmptyState>}
        </CardBody>
      </Card>

      {reversing && (
        <FormDialog
          title="عكس رصيد أول المدة"
          submitLabel="عكس المستند"
          isSubmitting={reverse.isPending}
          error={reverse.error ? errorMessage(reverse.error) : null}
          onClose={() => {
            setReversing(null);
            setReverseReason("");
            reverse.reset();
          }}
          onSubmit={() => reverse.mutate({ id: reversing.id, reason: reverseReason })}
        >
          <p className="text-sm text-slate-600">
            هيتخصم من المخزون كل الكميات اللي المستند ده زوّدها ({formatMoney(reversing.totalValue)} جنيه) وهيتعكس القيد المحاسبي. بعدها تقدر تسجّل رصيد جديد لنفس الأصناف.
          </p>
          <Field label="سبب العكس">
            <Textarea aria-label="سبب العكس" value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} required minLength={3} />
          </Field>
        </FormDialog>
      )}
    </div>
  );
}
