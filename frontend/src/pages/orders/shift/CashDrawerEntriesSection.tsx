import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "../../../shared/api/client";
import { Badge } from "../../../shared/ui/Badge";
import { Button } from "../../../shared/ui/Button";
import { Field, Input, Select } from "../../../shared/ui/Field";
import { errorMessage } from "../../../shared/api/errorMessage";
import { formatPrice } from "../posLabels";
import { CASH_ENTRY_TYPE_LABELS, SHIFT_QUERY_KEYS, type CashDrawerEntry, type CashEntryType, type PurchasableItem } from "./shiftTypes";
import { ShiftSection } from "./ShiftSection";
import { invoiceLinesPayload, invoiceTotal, type InvoiceLineDraft } from "./invoiceLines";

const emptyLine = (): InvoiceLineDraft => ({ key: crypto.randomUUID(), description: "", inventoryItemId: null, unit: "", quantity: "1", unitPrice: "" });

// تحويل فاتورة متسجلة لبنود الفورم علشان الكاشير يعدّلها (البنود القديمة من غير تفاصيل = بند واحد بالمبلغ)
function linesFromEntry(entry: CashDrawerEntry): InvoiceLineDraft[] {
  const lines = entry.lines ?? [];
  if (lines.length === 0) {
    return [{ key: crypto.randomUUID(), description: entry.label, inventoryItemId: null, unit: "", quantity: "1", unitPrice: String(entry.amount) }];
  }
  return lines.map((line) => ({
    key: crypto.randomUUID(),
    description: line.description,
    inventoryItemId: line.inventoryItemId,
    unit: line.unit ?? "",
    quantity: String(line.quantity),
    unitPrice: String(line.unitPrice),
  }));
}

// مصروف أو مشترى من درج الشيفت كفاتورة: مورد/محل، رقم فاتورة، وبنود (صنف، كمية، سعر)
export function CashDrawerEntriesSection({ shiftId }: { shiftId: string }) {
  const queryClient = useQueryClient();
  const [entryType, setEntryType] = useState<CashEntryType>("EXPENSE");
  const [vendorName, setVendorName] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [lines, setLines] = useState<InvoiceLineDraft[]>([emptyLine()]);
  const [editingId, setEditingId] = useState<string | null>(null);

  const entriesQuery = useQuery({
    queryKey: SHIFT_QUERY_KEYS.cashDrawerEntries(shiftId),
    queryFn: () => apiRequest<CashDrawerEntry[]>(`/shifts/${shiftId}/cash-drawer-entries`),
  });
  const itemsQuery = useQuery({
    queryKey: ["shifts", "purchasable-items"],
    queryFn: () => apiRequest<PurchasableItem[]>("/shifts/purchasable-items"),
    enabled: entryType === "PURCHASE",
    staleTime: 60_000,
  });
  const stockItems = itemsQuery.data ?? [];

  const payloadLines = invoiceLinesPayload(lines);
  const total = invoiceTotal(lines);
  const ready = payloadLines !== null && payloadLines.length > 0 && total > 0;

  function resetForm() {
    setEditingId(null);
    setVendorName("");
    setInvoiceNumber("");
    setLines([emptyLine()]);
  }

  function refresh() {
    queryClient.invalidateQueries({ queryKey: SHIFT_QUERY_KEYS.cashDrawerEntries(shiftId) });
    queryClient.invalidateQueries({ queryKey: SHIFT_QUERY_KEYS.preview(shiftId) });
  }

  function startEdit(entry: CashDrawerEntry) {
    setEditingId(entry.id);
    setEntryType(entry.entryType);
    setVendorName(entry.vendorName ?? "");
    setInvoiceNumber(entry.invoiceNumber ?? "");
    setLines(linesFromEntry(entry));
  }

  const addEntry = useMutation({
    mutationFn: () =>
      apiRequest(editingId ? `/shifts/${shiftId}/cash-drawer-entries/${editingId}` : `/shifts/${shiftId}/cash-drawer-entries`, {
        method: editingId ? "PATCH" : "POST",
        body: {
          entryType,
          items: payloadLines ?? [],
          ...(vendorName.trim() ? { vendorName: vendorName.trim(), label: vendorName.trim() } : {}),
          ...(invoiceNumber.trim() ? { invoiceNumber: invoiceNumber.trim() } : {}),
        },
      }),
    onSuccess: () => {
      resetForm();
      refresh();
    },
  });

  const removeEntry = useMutation({
    mutationFn: (entryId: string) => apiRequest(`/shifts/${shiftId}/cash-drawer-entries/${entryId}`, { method: "DELETE" }),
    onSuccess: (_data, entryId) => {
      if (entryId === editingId) resetForm();
      refresh();
    },
  });

  function updateLine(key: string, patch: Partial<InvoiceLineDraft>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function changeDescription(key: string, description: string) {
    const stockItem = entryType === "PURCHASE" ? stockItems.find((item) => item.name === description.trim()) : undefined;
    setLines((current) =>
      current.map((line) => {
        if (line.key !== key) return line;
        if (!stockItem) return { ...line, description, inventoryItemId: null };
        return {
          ...line,
          description,
          inventoryItemId: stockItem.id,
          unit: stockItem.unit,
          unitPrice: line.unitPrice || (stockItem.unitCost != null ? String(stockItem.unitCost) : ""),
        };
      })
    );
  }

  const entries = entriesQuery.data ?? [];
  const error = errorMessage(addEntry.error) || errorMessage(removeEntry.error);
  const listId = `stock-items-${shiftId}`;

  return (
    <ShiftSection>
      <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
        أي مصروف أو مشترى بيتسجل كمسودة وبيتخصم من كاش الدرج. تقدر تعدّله أو تمسحه طول ما الشيفت مفتوح، والمحاسب هو اللي بيعتمده.
      </p>
      {editingId && (
        <div className="mb-3 flex items-center justify-between rounded-md bg-blue-50 px-3 py-2 text-sm text-blue-800">
          <span>بتعدّل فاتورة متسجلة</span>
          <Button variant="secondary" onClick={resetForm}>إلغاء التعديل</Button>
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <Field label="النوع">
          <Select value={entryType} onChange={(e) => setEntryType(e.target.value as CashEntryType)} className="max-w-[130px]">
            {Object.entries(CASH_ENTRY_TYPE_LABELS).map(([value, typeLabel]) => <option key={value} value={value}>{typeLabel}</option>)}
          </Select>
        </Field>
        <Field label={entryType === "PURCHASE" ? "المورد / المحل" : "اتدفع لمين"}>
          <Input value={vendorName} onChange={(e) => setVendorName(e.target.value)} className="max-w-[200px]" placeholder="اختياري" />
        </Field>
        <Field label="رقم الفاتورة">
          <Input value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} className="max-w-[140px]" placeholder="اختياري" />
        </Field>
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <thead>
            <tr className="text-start text-xs text-slate-500">
              <th className="pb-1 text-start font-semibold">{entryType === "PURCHASE" ? "الصنف" : "البند"}</th>
              <th className="pb-1 text-start font-semibold">الكمية</th>
              <th className="pb-1 text-start font-semibold">الوحدة</th>
              <th className="pb-1 text-start font-semibold">سعر الوحدة</th>
              <th className="pb-1 text-start font-semibold">الإجمالي</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => {
              const lineTotal = Number(line.quantity) * Number(line.unitPrice);
              return (
                <tr key={line.key}>
                  <td className="py-1 pe-2">
                    <Input
                      aria-label="البند"
                      list={entryType === "PURCHASE" ? listId : undefined}
                      value={line.description}
                      onChange={(e) => changeDescription(line.key, e.target.value)}
                      placeholder={entryType === "PURCHASE" ? "اختار صنف أو اكتب اسمه" : "مثال: فاتورة كهرباء"}
                    />
                    {line.inventoryItemId && <p className="mt-0.5 text-xs text-emerald-600">هيدخل المخزن</p>}
                  </td>
                  <td className="py-1 pe-2"><Input aria-label="الكمية" type="number" min="0" step="any" value={line.quantity} onChange={(e) => updateLine(line.key, { quantity: e.target.value })} className="w-20" /></td>
                  <td className="py-1 pe-2"><Input aria-label="الوحدة" value={line.unit} disabled={!!line.inventoryItemId} onChange={(e) => updateLine(line.key, { unit: e.target.value })} className="w-20" /></td>
                  <td className="py-1 pe-2"><Input aria-label="سعر الوحدة" type="number" min="0" step="0.01" value={line.unitPrice} onChange={(e) => updateLine(line.key, { unitPrice: e.target.value })} className="w-24" /></td>
                  <td className="py-1 pe-2 font-semibold text-slate-800">{Number.isFinite(lineTotal) && lineTotal > 0 ? formatPrice(lineTotal) : "-"}</td>
                  <td className="py-1">
                    {lines.length > 1 && (
                      <button type="button" aria-label="شيل البند" onClick={() => setLines((c) => c.filter((l) => l.key !== line.key))} className="text-red-500 hover:text-red-700">×</button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <datalist id={listId}>
          {stockItems.map((item) => <option key={item.id} value={item.name} />)}
        </datalist>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <Button variant="secondary" onClick={() => setLines((c) => [...c, emptyLine()])}>+ بند</Button>
        <div className="flex items-center gap-3">
          <span className="text-sm text-slate-500">إجمالي الفاتورة</span>
          <span className="text-base font-bold text-slate-900">{formatPrice(total)}</span>
          <Button onClick={() => addEntry.mutate()} disabled={!ready || addEntry.isPending}>{editingId ? "حفظ التعديل" : "تسجيل"}</Button>
        </div>
      </div>
      {payloadLines === null && <p className="mt-2 text-xs text-amber-600">كمّل اسم وكمية وسعر كل بند، أو شيل البند الفاضي</p>}

      {error && <p className="mt-2 text-sm font-medium text-red-700">{error}</p>}

      {entries.length > 0 && (
        <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
          {entries.map((entry) => (
            <CashDrawerEntryRow
              key={entry.id}
              entry={entry}
              actions={
                entry.status !== "approved" && (
                  <span className="flex gap-2 text-xs">
                    <button type="button" className="text-blue-600 hover:underline" onClick={() => startEdit(entry)}>تعديل</button>
                    <button
                      type="button"
                      className="text-red-600 hover:underline"
                      disabled={removeEntry.isPending}
                      onClick={() => {
                        if (window.confirm("تمسح الفاتورة دي؟")) removeEntry.mutate(entry.id);
                      }}
                    >
                      مسح
                    </button>
                  </span>
                )
              }
            />
          ))}
        </div>
      )}
    </ShiftSection>
  );
}

export function CashDrawerEntryStatusBadge({ entry }: { entry: CashDrawerEntry }) {
  return entry.status === "approved" ? (
    <Badge tone="success" className="ms-2">اتعتمد</Badge>
  ) : (
    <Badge tone="warning" className="ms-2">مسودة — مستني اعتماد المحاسب</Badge>
  );
}

function CashDrawerEntryRow({ entry, actions }: { entry: CashDrawerEntry; actions?: ReactNode }) {
  const lines = entry.lines ?? [];
  return (
    <div className="text-sm">
      <div className="flex items-center justify-between">
        <span className="text-slate-600">
          <Badge tone={entry.entryType === "EXPENSE" ? "warning" : "info"} className="me-2">
            {CASH_ENTRY_TYPE_LABELS[entry.entryType]}
          </Badge>
          {entry.vendorName || entry.label}
          {entry.invoiceNumber && <span className="ms-2 text-xs text-slate-400">فاتورة #{entry.invoiceNumber}</span>}
          <CashDrawerEntryStatusBadge entry={entry} />
        </span>
        <span className="flex items-center gap-3">
          {actions}
          <span className="font-semibold text-slate-800">{formatPrice(entry.amount)}</span>
        </span>
      </div>
      {lines.length > 0 && (
        <ul className="mt-1 space-y-0.5 border-s-2 border-slate-200 ps-3 text-xs text-slate-500">
          {lines.map((line, i) => (
            <li key={i} className="flex justify-between">
              <span>{line.description} — {line.quantity}{line.unit ? ` ${line.unit}` : ""} × {formatPrice(line.unitPrice)}</span>
              <span>{formatPrice(line.lineTotal)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
