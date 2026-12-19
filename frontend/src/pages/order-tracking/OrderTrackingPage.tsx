import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "../../shared/api/client";
import { toQueryString } from "../../shared/api/usePaginatedQuery";
import { useOrderLiveUpdates } from "../../shared/api/orderLiveUpdates";
import { useAuth } from "../../shared/auth/AuthContext";
import { PERMISSION } from "../../shared/auth/permissions";
import { can, isCompanyWide } from "../../shared/auth/roles";
import { useBranchOptions } from "../../shared/auth/useBranchOptions";
import { Badge } from "../../shared/ui/Badge";
import { Button } from "../../shared/ui/Button";
import { Card, CardBody } from "../../shared/ui/Card";
import { Field, Select } from "../../shared/ui/Field";
import { DebouncedInput, ListFilters } from "../../shared/ui/ListFilters";
import { PageHeader } from "../../shared/ui/PageHeader";
import { Pagination } from "../../shared/ui/Pagination";
import { EmptyState, TBody, TD, TH, THead, TR, Table } from "../../shared/ui/Table";
import { Tabs } from "../../shared/ui/Tabs";
import { useListState } from "../../shared/ui/useListState";
import { formatPrice, labelOf, orderTypeLabel, SOURCE_LABELS } from "../orders/posLabels";
import { elapsedSinceCreation, elapsedSinceDispatch, formatClock, formatDayAndClock, formatMinutes, isLate, isOpen, todayInCairo } from "./trackingTime";
import { STAGE_LABELS, STAGE_TABS, STAGE_TONES, type OrderTrackingResponse, type TrackedOrder } from "./trackingTypes";

const PAGE_SIZE = 50;
const OFFLINE_REFRESH_MS = 10_000;
const LIVE_REFRESH_MS = 60_000;
const CLOCK_TICK_MS = 30_000;

const ORDER_TYPE_OPTIONS = [
  { value: "delivery", label: "دليفري" },
  { value: "takeaway", label: "تيك أواي" },
];
const SOURCE_OPTIONS = [{ value: "pos", label: "الكاشير" }, ...Object.entries(SOURCE_LABELS).map(([value, label]) => ({ value, label }))];
const NEXT_KITCHEN_STEP: Record<string, { status: string; label: string }> = {
  NEW: { status: "PREPARING", label: "قبول وطباعة" },
  PREPARING: { status: "READY", label: "جاهز" },
};

const PRINT_STYLES = "@media print { aside, header { display: none !important; } main { padding: 0 !important; } .lg\\:mr-64 { margin-right: 0 !important; } }";

export function OrderTrackingPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const companyWide = isCompanyWide(user);
  const { branches } = useBranchOptions(companyWide);
  const list = useListState(["stage", "q", "orderNo", "driverId", "orderType", "source", "from", "to", "branchId"] as const, {
    prefix: "tracking.",
    pageSize: PAGE_SIZE,
  });
  const today = todayInCairo();
  const from = list.filters.from || today;
  const to = list.filters.to || today;
  const branchId = companyWide ? list.filters.branchId : "";

  const live = useOrderLiveUpdates(branchId || undefined);
  const now = useNow(CLOCK_TICK_MS);

  const params = { ...list.params, from, to, branchId };
  const trackingQuery = useQuery({
    queryKey: ["orders", "tracking", params],
    queryFn: () => apiRequest<OrderTrackingResponse>(`/orders/tracking${toQueryString(params)}`),
    placeholderData: keepPreviousData,
    refetchInterval: live.connected ? LIVE_REFRESH_MS : OFFLINE_REFRESH_MS,
  });
  const data = trackingQuery.data;
  const orders = data?.items ?? [];
  const lateAfter = data?.lateAfterMinutes ?? 45;

  const permissions = {
    kitchen: can(user, PERMISSION.KITCHEN_ADVANCE),
    manageOrders: can(user, PERMISSION.ORDERS_MANAGE, PERMISSION.ORDERS_COMPLETE),
    manageAssignments: can(user, PERMISSION.DELIVERY_ASSIGNMENTS_MANAGE),
  };
  const showActions = permissions.kitchen || permissions.manageOrders || permissions.manageAssignments;
  const actions = useTrackingActions(() => queryClient.invalidateQueries({ queryKey: ["orders"] }));

  const tabs = useMemo(
    () => STAGE_TABS.map((t) => ({ key: t.key, label: `${t.label} (${data?.counts[t.key] ?? 0})` })),
    [data?.counts]
  );
  const driverOptions = (data?.drivers ?? []).map((d) => ({ value: d.id, label: d.name }));
  const filterState = { ...list, filters: { ...list.filters, from, to } };

  return (
    <div>
      <style>{PRINT_STYLES}</style>
      <PageHeader
        title="متابعة الطلبات"
        description="كل طلبات اليوم من المطبخ لحد التحصيل، مع الطيار والوقت."
        actions={
          <div className="flex items-center gap-2 print:hidden">
            <Badge tone={live.connected ? "success" : "neutral"}>{live.connected ? "مباشر" : "بيتحدّث كل 10 ثواني"}</Badge>
            <Button variant="secondary" onClick={() => window.print()}>طباعة</Button>
          </div>
        }
      />

      <div className="print:hidden">
        <Tabs tabs={tabs} active={list.filters.stage || "all"} onChange={(key) => list.setFilter("stage", key === "all" ? "" : key)} />
      </div>

      <Card>
        <CardBody className="p-0">
          <div className="print:hidden">
            <ListFilters
              state={filterState}
              search={{ label: "العميل", placeholder: "اسم العميل أو التليفون أو العنوان" }}
              dateRange
              selects={[
                { name: "driverId", label: "الطيار", options: driverOptions },
                { name: "orderType", label: "نوع الطلب", options: ORDER_TYPE_OPTIONS },
                { name: "source", label: "المصدر", options: SOURCE_OPTIONS },
              ]}
            >
              <Field label="رقم الطلب">
                <DebouncedInput value={list.filters.orderNo} placeholder="أول أرقام الطلب" onCommit={(value) => list.setFilter("orderNo", value)} />
              </Field>
              {companyWide && (
                <Field label="الفرع">
                  <Select value={list.filters.branchId} onChange={(e) => list.setFilter("branchId", e.target.value)}>
                    <option value="">كل الفروع</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </Select>
                </Field>
              )}
            </ListFilters>
          </div>

          <p className="hidden px-4 py-2 text-sm font-bold print:block">
            متابعة الطلبات من {from} إلى {to}
          </p>

          {actions.error && (
            <div role="alert" className="mx-4 mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 print:hidden">
              {actions.error}
            </div>
          )}

          <Table>
            <THead>
              <TR>
                <TH>رقم الطلب</TH>
                <TH>التاريخ</TH>
                <TH>العميل</TH>
                <TH>الأصناف</TH>
                <TH>الطيار</TH>
                <TH>الحالة</TH>
                <TH>وقت التوصيل</TH>
                <TH>من الطلب</TH>
                <TH>من خروج الطيار</TH>
                <TH>الإجمالي</TH>
                <TH>ملاحظات</TH>
                {showActions && <TH className="print:hidden">إجراء</TH>}
              </TR>
            </THead>
            <TBody>
              {orders.map((order) => (
                <TrackingRow
                  key={order.id}
                  order={order}
                  now={now}
                  lateAfter={lateAfter}
                  showBranch={companyWide && !branchId}
                  showActions={showActions}
                  permissions={permissions}
                  drivers={(data?.drivers ?? []).filter((d) => d.branchId === order.branchId)}
                  actions={actions}
                />
              ))}
            </TBody>
          </Table>
          {orders.length === 0 && !trackingQuery.isLoading && <EmptyState>مفيش طلبات بالفلاتر دي</EmptyState>}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-sm font-bold text-slate-800">
            <span data-testid="tracking-count">عدد الطلبات: {data?.total ?? 0}</span>
            <span data-testid="tracking-total">إجمالي القيمة: {formatPrice(data?.totalValue ?? 0)}</span>
          </div>
          <div className="print:hidden">
            <Pagination total={data?.total ?? 0} limit={list.limit} offset={list.offset} onPageChange={list.setPage} isFetching={trackingQuery.isFetching} />
          </div>
        </CardBody>
      </Card>
    </div>
  );
}

export interface RowPermissions {
  kitchen: boolean;
  manageOrders: boolean;
  manageAssignments: boolean;
}

function TrackingRow({
  order,
  now,
  lateAfter,
  showBranch,
  showActions,
  permissions,
  drivers,
  actions,
}: {
  order: TrackedOrder;
  now: number;
  lateAfter: number;
  showBranch: boolean;
  showActions: boolean;
  permissions: RowPermissions;
  drivers: Array<{ id: string; name: string }>;
  actions: TrackingActions;
}) {
  const late = isLate(order, now, lateAfter);
  const sinceCreation = elapsedSinceCreation(order, now);
  const sinceDispatch = elapsedSinceDispatch(order, now);
  const assignment = order.assignment;

  return (
    <TR className={late ? "bg-red-50" : "hover:bg-slate-50"} data-testid={`tracking-row-${order.id}`}>
      <TD className="whitespace-nowrap">
        {order.orderNumber ? (
          <span className="text-base font-bold text-slate-900">#{order.orderNumber}</span>
        ) : (
          <span className="font-mono text-xs font-bold">{order.id.slice(0, 8)}</span>
        )}
        <div className="mt-1 flex flex-wrap gap-1">
          <Badge tone="neutral">{orderTypeLabel(order.orderType)}</Badge>
          {order.source !== "pos" && <Badge tone="info">{labelOf(SOURCE_LABELS, order.source)}</Badge>}
        </div>
        {showBranch && order.branchName && <p className="mt-1 text-xs text-slate-500">{order.branchName}</p>}
      </TD>
      <TD className="whitespace-nowrap text-xs">{formatDayAndClock(order.createdAt)}</TD>
      <TD className="max-w-[14rem]">
        <p className="font-semibold text-slate-900">{order.customerName || "-"}</p>
        {order.customerPhone && <p className="text-xs" dir="ltr">{order.customerPhone}</p>}
        {order.addressDetails && <p className="text-xs text-slate-500">{order.addressDetails}</p>}
      </TD>
      <TD className="min-w-[10rem] max-w-[16rem] text-xs">
        {order.items?.length ? (
          <ul className="space-y-0.5">
            {order.items.map((line, i) => (
              <li key={i}>
                {line.name} <span className="font-semibold">× {line.quantity}</span>
              </li>
            ))}
          </ul>
        ) : (
          "-"
        )}
      </TD>
      <TD className="whitespace-nowrap">
        {assignment ? (
          <>
            <p className="font-semibold">{assignment.driverName}</p>
            {assignment.driverPhone && <p className="text-xs" dir="ltr">{assignment.driverPhone}</p>}
          </>
        ) : (
          "-"
        )}
      </TD>
      <TD className="whitespace-nowrap">
        <Badge tone={STAGE_TONES[order.stage]}>{STAGE_LABELS[order.stage]}</Badge>
        {order.stage === "collected" && assignment && (
          <p className={`mt-1 text-xs font-semibold ${assignment.settled ? "text-emerald-700" : "text-amber-700"}`}>
            {assignment.settled ? "اتسوّى مع الطيار" : "لسه متسوّاش مع الطيار"}
          </p>
        )}
      </TD>
      <TD className="whitespace-nowrap text-xs">{assignment?.deliveredAt ? formatClock(assignment.deliveredAt) : "-"}</TD>
      <TD className={`whitespace-nowrap ${late ? "font-bold text-red-700" : ""}`} data-testid="since-creation">
        {sinceCreation === null ? "-" : formatMinutes(sinceCreation)}
        {late && <span className="ms-1 text-xs">متأخر</span>}
      </TD>
      <TD className="whitespace-nowrap" data-testid="since-dispatch">{sinceDispatch === null ? "-" : formatMinutes(sinceDispatch)}</TD>
      <TD className="whitespace-nowrap font-bold text-slate-900">{formatPrice(order.total)}</TD>
      <TD className="max-w-[12rem] text-xs text-amber-700">{order.customerNotes || ""}</TD>
      {showActions && (
        <TD className="print:hidden">
          <RowActions order={order} permissions={permissions} drivers={drivers} actions={actions} />
        </TD>
      )}
    </TR>
  );
}

export function RowActions({
  order,
  permissions,
  drivers,
  actions,
}: {
  order: TrackedOrder;
  permissions: RowPermissions;
  drivers: Array<{ id: string; name: string }>;
  actions: TrackingActions;
}) {
  const [driverId, setDriverId] = useState("");
  if (!isOpen(order)) return null;
  const isDelivery = order.orderType === "delivery";
  const assignment = order.assignment;
  const kitchenStep = order.stage === "not_started" || order.stage === "preparing" ? NEXT_KITCHEN_STEP[order.kitchenStatus] : undefined;
  const canAssign = isDelivery && !assignment && permissions.manageAssignments && drivers.length > 0;
  const canDispatch = isDelivery && !!assignment && order.stage !== "on_the_way" && permissions.manageOrders && (assignment.status !== "ASSIGNED" || permissions.manageAssignments);
  const canComplete = permissions.manageOrders && (isDelivery ? order.stage === "on_the_way" && (!assignment || assignment.status === "DELIVERED" || permissions.manageAssignments) : true);
  const busy = actions.isPending;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {kitchenStep && permissions.kitchen && (
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => actions.advanceKitchen(order, kitchenStep.status)}>
          {kitchenStep.label}
        </Button>
      )}
      {canAssign && (
        <div className="flex items-center gap-1">
          <Select aria-label="اختار الطيار" className="w-32" value={driverId} onChange={(e) => setDriverId(e.target.value)}>
            <option value="">اختار الطيار</option>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </Select>
          <Button size="sm" variant="secondary" disabled={busy || !driverId} onClick={() => actions.assignDriver(order, driverId)}>
            تعيين
          </Button>
        </div>
      )}
      {canDispatch && (
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => actions.dispatch(order)}>
          خرج مع الطيار
        </Button>
      )}
      {canComplete && (
        <Button size="sm" disabled={busy} onClick={() => actions.complete(order)}>
          {isDelivery ? "تم التحصيل" : "تم التسليم"}
        </Button>
      )}
    </div>
  );
}

type TrackingActions = ReturnType<typeof useTrackingActions>;

export function useTrackingActions(onDone: () => void) {
  const mutation = useMutation({
    mutationFn: async (steps: Array<{ path: string; method: "PATCH" | "POST"; body: Record<string, unknown> }>) => {
      for (const step of steps) await apiRequest(step.path, { method: step.method, body: step.body });
    },
    onSettled: onDone,
  });
  const run = (steps: Array<{ path: string; method: "PATCH" | "POST"; body: Record<string, unknown> }>) => mutation.mutate(steps);
  const assignmentStep = (id: string, status: string) => ({ path: `/delivery/assignments/${id}/status`, method: "PATCH" as const, body: { status } });
  const orderStatusStep = (id: string, status: string) => ({ path: `/orders/${id}/status`, method: "PATCH" as const, body: { status } });

  return {
    isPending: mutation.isPending,
    error: mutation.error ? mutation.error.message || "حصلت مشكلة، جرّب تاني" : null,
    advanceKitchen: (order: TrackedOrder, kitchenStatus: string) =>
      run([{ path: `/orders/${order.id}/kitchen-status`, method: "PATCH", body: { kitchenStatus } }]),
    assignDriver: (order: TrackedOrder, driverId: string) =>
      run([{ path: "/delivery/assignments", method: "POST", body: { orderId: order.id, driverId } }]),
    dispatch: (order: TrackedOrder) =>
      run([
        ...(order.assignment?.status === "ASSIGNED" ? [assignmentStep(order.assignment.id, "OUT_FOR_DELIVERY")] : []),
        ...(order.status === "preparing" ? [orderStatusStep(order.id, "out_for_delivery")] : []),
      ]),
    complete: (order: TrackedOrder) =>
      run([
        ...(order.assignment?.status === "ASSIGNED" ? [assignmentStep(order.assignment.id, "OUT_FOR_DELIVERY")] : []),
        ...(order.assignment && ["ASSIGNED", "OUT_FOR_DELIVERY"].includes(order.assignment.status) ? [assignmentStep(order.assignment.id, "DELIVERED")] : []),
        orderStatusStep(order.id, "completed"),
      ]),
  };
}

function useNow(tickMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), tickMs);
    return () => clearInterval(timer);
  }, [tickMs]);
  return now;
}
