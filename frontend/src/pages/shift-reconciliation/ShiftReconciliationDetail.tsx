import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "../../shared/api/client";
import { errorMessage } from "../../shared/api/errorMessage";
import { useCan } from "../../shared/auth/AuthContext";
import { PERMISSION } from "../../shared/auth/permissions";
import { usePaginatedQuery } from "../../shared/api/usePaginatedQuery";
import { Badge, Button, Card, CardBody, CardHeader, CardTitle, Field, Input, Pagination, TBody, TD, TH, THead, TR, Table, Textarea, useListState } from "../../shared/ui";
import { METHOD_KIND_LABELS, ORDER_TYPE_LABELS, formatMoney, type ShiftDrawerEntry, type ShiftOrderLine, type ShiftReconciliation, type ShortageResolution } from "./types";

export const SHIFT_ORDERS_LIST_PREFIX = "orders.";
const SHIFT_ORDERS_PAGE_SIZE = 20;

const UNPAID_METHOD_LABEL = "بدون دفع مسجّل";

function StatTile({ label, value, tone }: { label: string; value: string; tone?: "danger" | "success" }) {
  const toneClass = tone === "danger" ? "text-red-600" : tone === "success" ? "text-emerald-600" : "text-slate-900";
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="text-xs font-semibold text-slate-500">{label}</div>
      <div className={`mt-1 text-lg font-extrabold ${toneClass}`}>{value}</div>
    </div>
  );
}

export function ShiftReconciliationDetail({ shiftId }: { shiftId: string }) {
  const allowed = useCan();
  const canReconcile = allowed(PERMISSION.SHIFTS_RECONCILE);
  const query = useQuery({
    queryKey: ["shifts", "reconciliation", shiftId],
    queryFn: () => apiRequest<ShiftReconciliation>(`/shifts/${shiftId}/reconciliation`),
  });

  if (query.isLoading) return <p className="text-slate-500">جاري التحميل...</p>;
  if (query.isError || !query.data) return <p className="text-red-600">{errorMessage(query.error) ?? "تعذر تحميل الشيفت"}</p>;

  const data = query.data;
  const { shift } = data;
  const variance = shift.cashVariance ?? 0;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>
            شيفت {shift.cashierName ?? ""} — {new Date(shift.openedAt).toLocaleString("ar-EG")}
            {shift.closedAt ? ` إلى ${new Date(shift.closedAt).toLocaleString("ar-EG")}` : ""}
          </CardTitle>
        </CardHeader>
        <CardBody>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile label="رصيد الافتتاح" value={formatMoney(shift.openingCash)} />
            <StatTile label="الكاش المتوقع في الدرج" value={formatMoney(shift.expectedCash ?? 0)} />
            <StatTile label="الكاش الفعلي المسلَّم" value={formatMoney(shift.actualCash ?? 0)} />
            <StatTile label="فرق الدرج" value={formatMoney(variance)} tone={variance < 0 ? "danger" : variance > 0 ? "success" : undefined} />
            <StatTile label="إجمالي المبيعات" value={formatMoney(data.grandTotal)} />
            <StatTile label="عدد الطلبات المحسوبة" value={String(data.countedOrderCount)} />
            <StatTile label="مصروفات من الدرج" value={formatMoney(shift.cashExpensesTotal)} />
            <StatTile label="مشتريات من الدرج" value={formatMoney(shift.cashPurchasesTotal)} />
          </div>
          {shift.closingNotes && <p className="mt-3 text-sm text-slate-600">ملاحظات الكاشير: {shift.closingNotes}</p>}
          {shift.varianceReviewNotes && <p className="mt-1 text-sm text-slate-600">ملاحظات مراجعة المدير: {shift.varianceReviewNotes}</p>}
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>إجمالي كل طريقة دفع</CardTitle>
        </CardHeader>
        <CardBody className="p-0">
          <Table>
            <THead>
              <TR><TH>طريقة الدفع</TH><TH>النوع</TH><TH>عدد الطلبات</TH><TH>الإجمالي</TH></TR>
            </THead>
            <TBody>
              {data.methodTotals.map((method) => (
                <TR key={method.paymentMethodId ?? "none"}>
                  <TD className="font-semibold">{method.name ?? UNPAID_METHOD_LABEL}</TD>
                  <TD>{method.kind ? METHOD_KIND_LABELS[method.kind] ?? method.kind : "—"}</TD>
                  <TD>{method.orderCount}</TD>
                  <TD className="font-bold">{formatMoney(method.total)}</TD>
                </TR>
              ))}
              <TR className="bg-slate-50">
                <TD className="font-extrabold">الإجمالي</TD>
                <TD />
                <TD className="font-extrabold">{data.countedOrderCount}</TD>
                <TD className="font-extrabold">{formatMoney(data.grandTotal)}</TD>
              </TR>
            </TBody>
          </Table>
        </CardBody>
      </Card>

      <ShiftOrdersCard shiftId={shiftId} cancelledOrderCount={data.cancelledOrderCount} />

      {data.drawerEntries.length > 0 && <DrawerEntriesCard shiftId={shiftId} entries={data.drawerEntries} />}

      {shift.reconciliationStatus === "RECONCILED" ? (
        <ReconciledSummary data={data} />
      ) : canReconcile ? (
        <ReconcileForm data={data} />
      ) : null}
    </div>
  );
}

// الكاشير بيسجّل المصروفات والمشتريات كمسودة؛ المحاسب بيعتمدها هنا فبيترحّل القيد ويدخل المخزن
function DrawerEntriesCard({ shiftId, entries }: { shiftId: string; entries: ShiftDrawerEntry[] }) {
  const allowed = useCan();
  const canApprove = allowed(PERMISSION.SHIFTS_APPROVE_CASH_ENTRY);
  const queryClient = useQueryClient();
  const approve = useMutation({
    mutationFn: (entryId: string) => apiRequest(`/shifts/${shiftId}/cash-drawer-entries/${entryId}/approve`, { method: "POST" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["shifts", "reconciliation", shiftId] }),
  });
  const pending = entries.filter((entry) => entry.status !== "approved").length;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          مصروفات ومشتريات من الدرج
          {pending > 0 && <Badge tone="warning" className="ms-2">{pending} مستنية اعتماد</Badge>}
        </CardTitle>
      </CardHeader>
      <CardBody className="p-0">
        {approve.error && <p className="px-4 pt-3 text-sm font-medium text-red-700">{errorMessage(approve.error)}</p>}
        <Table>
          <THead>
            <TR><TH>الوقت</TH><TH>النوع</TH><TH>البيان</TH><TH>المبلغ</TH><TH>الحالة</TH></TR>
          </THead>
          <TBody>
            {entries.map((entry) => (
              <TR key={entry.id}>
                <TD>{new Date(entry.createdAt).toLocaleTimeString("ar-EG")}</TD>
                <TD>{entry.entryType === "EXPENSE" ? "مصروف" : "مشتريات"}</TD>
                <TD>
                  {entry.vendorName || entry.label}
                  {entry.invoiceNumber ? ` — فاتورة #${entry.invoiceNumber}` : ""}
                  {entry.notes ? ` — ${entry.notes}` : ""}
                  {(entry.lines ?? []).length > 0 && (
                    <ul className="mt-1 text-xs text-slate-500">
                      {(entry.lines ?? []).map((line, i) => (
                        <li key={i}>{line.description} — {line.quantity}{line.unit ? ` ${line.unit}` : ""} × {formatMoney(line.unitPrice)} = {formatMoney(line.lineTotal)}</li>
                      ))}
                    </ul>
                  )}
                </TD>
                <TD>{formatMoney(entry.amount)}</TD>
                <TD>
                  {entry.status === "approved" ? (
                    <Badge tone="success">اتعتمد</Badge>
                  ) : canApprove ? (
                    <Button onClick={() => approve.mutate(entry.id)} disabled={approve.isPending}>اعتماد</Button>
                  ) : (
                    <Badge tone="warning">مسودة</Badge>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </CardBody>
    </Card>
  );
}

function ShiftOrdersCard({ shiftId, cancelledOrderCount }: { shiftId: string; cancelledOrderCount: number }) {
  const list = useListState([] as const, { prefix: SHIFT_ORDERS_LIST_PREFIX, pageSize: SHIFT_ORDERS_PAGE_SIZE });
  const ordersQuery = usePaginatedQuery<ShiftOrderLine>(["shifts", "reconciliation", shiftId, "orders"], `/shifts/${shiftId}/orders`, list.params);
  const page = ordersQuery.data;
  const orders = page?.items ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          طلبات الشيفت ({page?.total ?? 0})
          {cancelledOrderCount > 0 && <span className="ms-2 text-sm font-normal text-slate-500">منها {cancelledOrderCount} ملغي ومش محسوب</span>}
        </CardTitle>
      </CardHeader>
      <CardBody className="p-0">
        <Table>
          <THead>
            <TR><TH>الوقت</TH><TH>رقم الطلب</TH><TH>النوع</TH><TH>العميل</TH><TH>طريقة الدفع</TH><TH>قيمة الطلب</TH><TH>المدفوع</TH><TH>الحالة</TH></TR>
          </THead>
          <TBody>
            {orders.length === 0 && (
              <TR><TD colSpan={8} className="text-center text-slate-500">{ordersQuery.isLoading ? "جاري التحميل..." : "مفيش طلبات في الشيفت ده"}</TD></TR>
            )}
            {orders.map((order) => {
              const cancelled = order.status === "cancelled";
              const amountMismatch = order.paidAmount !== null && order.paidAmount !== order.total;
              return (
                <TR key={order.orderId} className={cancelled ? "text-slate-400 line-through" : ""}>
                  <TD>{new Date(order.createdAt).toLocaleTimeString("ar-EG")}</TD>
                  <TD className="font-mono text-xs">{order.orderId.slice(0, 8)}</TD>
                  <TD>{ORDER_TYPE_LABELS[order.orderType] ?? order.orderType}</TD>
                  <TD>{order.customerName ?? "—"}</TD>
                  <TD>{order.paymentMethodName ?? UNPAID_METHOD_LABEL}</TD>
                  <TD>{formatMoney(order.total)}</TD>
                  <TD className={amountMismatch ? "font-bold text-amber-600" : ""}>{order.paidAmount === null ? "—" : formatMoney(order.paidAmount)}</TD>
                  <TD>{cancelled ? <Badge tone="danger">ملغي</Badge> : <Badge tone="neutral">{order.status}</Badge>}</TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
        {page && <Pagination total={page.total} limit={page.limit} offset={page.offset} onPageChange={list.setPage} isFetching={ordersQuery.isFetching} />}
      </CardBody>
    </Card>
  );
}

function ReconciledSummary({ data }: { data: ShiftReconciliation }) {
  const { shift } = data;
  return (
    <Card className="border-emerald-300">
      <CardHeader>
        <CardTitle>الشيفت اتقفل محاسبيًا</CardTitle>
      </CardHeader>
      <CardBody className="space-y-1 text-sm text-slate-700">
        <p>بواسطة: {shift.reconciledByName ?? "—"} {shift.reconciledAt ? `— ${new Date(shift.reconciledAt).toLocaleString("ar-EG")}` : ""}</p>
        <p>
          العجز المسجّل:{" "}
          <span className={shift.shortageAmount > 0 ? "font-bold text-red-600" : "font-bold"}>{formatMoney(shift.shortageAmount)}</span>
          {shift.shortageResolution === "CASHIER_ADVANCE" && <> — اتسجل سلفة على {data.employee?.name ?? "الكاشير"} وهتتخصم من المرتب</>}
          {shift.shortageResolution === "PURCHASE" && <> — اتسجل مشتريات نقدية من الدرج (تظهر في صفحة المشتريات)</>}
        </p>
        {shift.reconciliationNotes && <p>ملاحظات: {shift.reconciliationNotes}</p>}
      </CardBody>
    </Card>
  );
}

function ReconcileForm({ data }: { data: ShiftReconciliation }) {
  const queryClient = useQueryClient();
  const [shortage, setShortage] = useState(String(data.suggestedShortage));
  const [notes, setNotes] = useState("");
  const [resolution, setResolution] = useState<ShortageResolution>(data.employee ? "CASHIER_ADVANCE" : "PURCHASE");
  const [purchaseDescription, setPurchaseDescription] = useState("");
  const shortageAmount = Number(shortage);
  const hasShortage = shortageAmount > 0;
  const invalidAmount = shortage.trim() === "" || !Number.isFinite(shortageAmount) || shortageAmount < 0;
  const needsEmployee = hasShortage && resolution === "CASHIER_ADVANCE" && !data.employee;
  const needsDescription = hasShortage && resolution === "PURCHASE" && purchaseDescription.trim() === "";
  const blocked = invalidAmount || needsEmployee || needsDescription;

  const reconcile = useMutation({
    mutationFn: () =>
      apiRequest(`/shifts/${data.shift.id}/reconcile`, {
        method: "POST",
        body: {
          shortageAmount: Math.round(shortageAmount * 100) / 100,
          shortageResolution: hasShortage ? resolution : undefined,
          purchaseDescription: hasShortage && resolution === "PURCHASE" ? purchaseDescription.trim() : undefined,
          notes: notes.trim() || undefined,
        },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shifts"] });
      queryClient.invalidateQueries({ queryKey: ["hr"] });
      queryClient.invalidateQueries({ queryKey: ["purchases"] });
    },
  });

  const error = errorMessage(reconcile.error);
  const submitLabel = !hasShortage
    ? "تقفيل الشيفت (الحساب مظبوط)"
    : resolution === "CASHIER_ADVANCE"
      ? `تقفيل وتسجيل ${formatMoney(shortageAmount)} سلفة على الكاشير`
      : `تقفيل وتسجيل ${formatMoney(shortageAmount)} مشتريات`;

  return (
    <Card className="border-sky-300">
      <CardHeader>
        <CardTitle>تقفيل الشيفت</CardTitle>
      </CardHeader>
      <CardBody>
        <form
          className="grid gap-4 md:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!blocked) reconcile.mutate();
          }}
        >
          <Field label="المبلغ الناقص (العجز)">
            <Input type="number" min={0} step="0.01" value={shortage} onChange={(e) => setShortage(e.target.value)} />
          </Field>
          <Field label="ملاحظات">
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          {hasShortage && (
            <fieldset className="space-y-2 md:col-span-2">
              <legend className="mb-1 text-xs font-semibold text-slate-600">المبلغ الناقص هيتسجل إزاي؟</legend>
              <label className="flex items-center gap-2 text-sm">
                <input type="radio" name="shortage-resolution" checked={resolution === "CASHIER_ADVANCE"} onChange={() => setResolution("CASHIER_ADVANCE")} />
                سلفة على الكاشير (تتخصم من المرتب)
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="radio" name="shortage-resolution" checked={resolution === "PURCHASE"} onChange={() => setResolution("PURCHASE")} />
                مشتريات اتشرت من الدرج (من غير ما تتسجل على الكاشير)
              </label>
              {resolution === "PURCHASE" && (
                <Field label="اتشرى إيه؟">
                  <Input value={purchaseDescription} maxLength={200} placeholder="مثلًا: عيش، خضار، أكياس" onChange={(e) => setPurchaseDescription(e.target.value)} />
                </Field>
              )}
            </fieldset>
          )}
          <div className="space-y-2 text-sm md:col-span-2">
            {data.suggestedShortage > 0 && <p className="text-slate-600">فرق الدرج وقت القفل كان عجز {formatMoney(data.suggestedShortage)}.</p>}
            {hasShortage && resolution === "CASHIER_ADVANCE" && data.employee && (
              <p className="text-slate-700">العجز هيتسجل سلفة على الموظف <span className="font-bold">{data.employee.name}</span> وهيتخصم من المرتب الجاي.</p>
            )}
            {hasShortage && resolution === "PURCHASE" && (
              <p className="text-slate-700">المبلغ هيتسجل مشتريات نقدية بتاريخ الشيفت ويظهر في صفحة المشتريات، ومش هيتسجل على الكاشير.</p>
            )}
            {needsEmployee && (
              <p className="font-semibold text-red-600">الكاشير مش مربوط بموظف في الموارد البشرية، اربطه الأول عشان العجز يتسجل عليه.</p>
            )}
            {error && <p className="font-semibold text-red-600">{error}</p>}
          </div>
          <div className="md:col-span-2">
            <Button type="submit" variant={hasShortage && resolution === "CASHIER_ADVANCE" ? "danger" : "primary"} disabled={blocked || reconcile.isPending}>
              {reconcile.isPending ? "جاري التقفيل..." : submitLabel}
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
