import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "../../shared/api/client";
import { useAuth } from "../../shared/auth/AuthContext";
import { usePaginatedQuery } from "../../shared/api/usePaginatedQuery";
import { useOrderLiveUpdates } from "../../shared/api/orderLiveUpdates";
import { Badge } from "../../shared/ui/Badge";
import { Button } from "../../shared/ui/Button";
import { Card, CardBody, CardHeader, CardTitle } from "../../shared/ui/Card";
import { ListFilters } from "../../shared/ui/ListFilters";
import { Pagination } from "../../shared/ui/Pagination";
import { EmptyState, TBody, TD, TH, THead, TR, Table } from "../../shared/ui/Table";
import { useListState } from "../../shared/ui/useListState";
import { formatClock, formatPrice, labelOf, ORDER_TYPES, orderTypeLabel, SOURCE_LABELS, STATUS_LABELS } from "./posLabels";
import type { Order, OrderLine } from "./posTypes";
import { CancelOrderDialog, isCancellable } from "./CancelOrderDialog";
import { OrderDetailsDialog } from "./OrderDetailsDialog";
import { canEditOrder } from "./editOrder";
import { playEditedOrderAlert, playNewOrderChime } from "../../shared/sound/chimes";
import { DriverCollectionDialog } from "./DriverCollectionDialog";
import { can } from "../../shared/auth/roles";
import { PERMISSION } from "../../shared/auth/permissions";
import { RowActions, useTrackingActions } from "../order-tracking/OrderTrackingPage";
import { STAGE_LABELS, STAGE_TONES, type OrderTrackingResponse, type TrackingStage } from "../order-tracking/trackingTypes";

const OFFLINE_REFRESH_MS = 10_000;
const CLOCK_SKEW_MARGIN_MS = 5 * 60_000;

const toOptions = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));

const ORDER_FILTERS = [
  { name: "status" as const, label: "الحالة", options: toOptions(STATUS_LABELS) },
  { name: "orderType" as const, label: "النوع", options: ORDER_TYPES },
  { name: "source" as const, label: "المصدر", options: [{ value: "pos", label: "الكاشير" }, ...toOptions(SOURCE_LABELS)] },
];

export function useOrdersListState() {
  return useListState(["q", "status", "orderType", "source", "from", "to"] as const, { prefix: "orders." });
}

export type OrdersListState = ReturnType<typeof useOrdersListState>;

export function OrdersListCard({
  listState,
  branchId,
  canManageOrders,
  describeOrderLine,
  onEditOrder,
}: {
  listState: OrdersListState;
  branchId: string;
  canManageOrders: boolean;
  describeOrderLine: (line: OrderLine) => string;
  onEditOrder?: (order: Order) => void;
}) {
  const queryClient = useQueryClient();
  const live = useOrderLiveUpdates(branchId);
  const ordersQuery = usePaginatedQuery<Order>(["orders"], "/orders", { ...listState.params, branchId }, { refetchInterval: live.connected ? false : OFFLINE_REFRESH_MS });
  const orders = ordersQuery.data?.items ?? [];
  const total = ordersQuery.data?.total ?? 0;
  const newOrders = useIncomingOrders(ordersQuery.data ? orders : undefined);
  const [cancelling, setCancelling] = useState<Order | null>(null);
  const [collecting, setCollecting] = useState(false);
  const [viewing, setViewing] = useState<Order | null>(null);
  const { user } = useAuth();
  const dispatchPermissions = {
    kitchen: false,
    manageOrders: can(user, PERMISSION.ORDERS_MANAGE, PERMISSION.ORDERS_COMPLETE),
    manageAssignments: can(user, PERMISSION.DELIVERY_ASSIGNMENTS_MANAGE),
  };
  const canCollectFromDrivers = can(user, PERMISSION.DELIVERY_SETTLEMENTS_CREATE);
  // الكاشير يعدّل بس، الإلغاء للمحاسب (ومدير الفرع/الأدمن معاهم الاتنين)
  const canCancelOrders = canManageOrders || can(user, PERMISSION.ORDERS_CANCEL);
  const canEditOrders = canManageOrders || can(user, PERMISSION.ORDERS_EDIT);
  // نفس بيانات شاشة المتابعة (الطيار وحالة التوصيل) علشان الشاشتين يعرضوا نفس الحالة ونفس الأزرار
  // من أقدم أوردر دليفري ظاهر في الصفحة (مش النهارده بس) علشان أوردرات امبارح المفتوحة تاخد نفس الحالة والأزرار
  const trackingFrom = earliestDeliveryDay(orders);
  const trackingQuery = useQuery({
    queryKey: ["orders", "tracking", "pos", branchId, trackingFrom],
    queryFn: () => apiRequest<OrderTrackingResponse>(`/orders/tracking?branchId=${branchId}&orderType=delivery&from=${trackingFrom}&paginate=1&limit=100`),
    enabled: !!branchId && !!trackingFrom,
    refetchInterval: live.connected ? false : OFFLINE_REFRESH_MS,
  });
  const tracked = new Map((trackingQuery.data?.items ?? []).map((o) => [o.id, o]));
  const branchDrivers = (trackingQuery.data?.drivers ?? []).filter((d) => d.branchId === branchId);
  const dispatchActions = useTrackingActions(() => {
    queryClient.invalidateQueries({ queryKey: ["orders"] });
    queryClient.invalidateQueries({ queryKey: ["delivery"] });
  });

  const completeOrder = useMutation({
    mutationFn: (id: string) => apiRequest(`/orders/${id}/status`, { method: "PATCH", body: { status: "completed" } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["orders"] }),
  });

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>الطلبات ({total})</CardTitle>
        <div className="flex items-center gap-2">
          {canCollectFromDrivers && (
            <Button size="sm" variant="secondary" onClick={() => setCollecting(true)}>
              تحصيل من الطيارين
            </Button>
          )}
          <Badge tone={live.connected ? "success" : "neutral"}>{live.connected ? "مباشر" : "بيتحدّث كل 10 ثواني"}</Badge>
        </div>
      </CardHeader>
      <CardBody className="p-0">
        {newOrders.count > 0 && (
          <div role="alert" className="m-4 flex items-center justify-between gap-3 rounded-lg bg-amber-50 px-3 py-2 text-sm font-bold text-amber-800">
            <span>{newOrders.count === 1 ? "وصل طلب جديد" : `وصلت ${newOrders.count} طلبات جديدة`}</span>
            <button type="button" className="shrink-0 text-amber-600 hover:text-amber-900" onClick={newOrders.dismiss}>تمام</button>
          </div>
        )}
        {newOrders.editedNumbers.length > 0 && (
          <div role="alert" className="m-4 flex items-center justify-between gap-3 rounded-lg border-2 border-red-400 bg-red-50 px-3 py-2 text-sm font-bold text-red-800">
            <span>⚠️ اتعدّل أوردر {newOrders.editedNumbers.join("، ")} — الأوردر القديم اتلغى، اشتغل على المعدّل بس</span>
            <button type="button" className="shrink-0 text-red-600 hover:text-red-900" onClick={newOrders.dismissEdited}>تمام</button>
          </div>
        )}
        {dispatchActions.error && <p role="alert" className="mx-4 mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{dispatchActions.error}</p>}
        <ListFilters state={listState} search={{ placeholder: "اسم العميل أو التليفون أو الترابيزة" }} dateRange selects={ORDER_FILTERS} />
        <Table>
          <THead>
            <TR>
              <TH>النوع</TH>
              <TH>الأصناف</TH>
              <TH>الإجمالي</TH>
              <TH>الحالة</TH>
              <TH>إجراء</TH>
            </TR>
          </THead>
          <TBody>
            {orders.map((order) => {
              const trackedOrder = tracked.get(order.id);
              const stage = trackedOrder?.stage ?? stageOf(order);
              const viaDriver = order.orderType === "delivery" && !!trackedOrder && dispatchPermissions.manageAssignments;
              return (
              <TR key={order.id} className={`cursor-pointer ${isLiveEdit(order) ? "bg-red-50 hover:bg-red-100" : "hover:bg-slate-50"}`} onClick={() => setViewing(order)} title="اضغط لعرض الأوردر">
                <TD><OrderTypeBadges order={order} /></TD>
                <TD className="max-w-xs"><OrderContents order={order} describeOrderLine={describeOrderLine} /></TD>
                <TD className="font-bold text-slate-900">{formatPrice(order.total)}</TD>
                <TD>
                  <Badge tone={STAGE_TONES[stage]}>{STAGE_LABELS[stage]}</Badge>
                  {trackedOrder?.assignment && <p className="mt-1 text-xs text-slate-500">🛵 {trackedOrder.assignment.driverName}</p>}
                </TD>
                <TD onClick={(e) => e.stopPropagation()}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {viaDriver && trackedOrder && (
                      <RowActions order={trackedOrder} permissions={dispatchPermissions} drivers={branchDrivers} actions={dispatchActions} />
                    )}
                    {order.status === "preparing" && canManageOrders && !viaDriver && (
                      <Button size="sm" variant="secondary" onClick={() => completeOrder.mutate(order.id)} disabled={completeOrder.isPending}>
                        إتمام
                      </Button>
                    )}
                    {isCancellable(order) && canCancelOrders && (
                      <Button size="sm" variant="danger" onClick={() => setCancelling(order)}>
                        إلغاء
                      </Button>
                    )}
                  </div>
                </TD>
              </TR>
              );
            })}
          </TBody>
        </Table>
        {orders.length === 0 && !ordersQuery.isLoading && <EmptyState>مفيش طلبات بالفلاتر دي</EmptyState>}
        <Pagination
          total={total}
          limit={listState.limit}
          offset={listState.offset}
          onPageChange={listState.setPage}
          isFetching={ordersQuery.isFetching}
        />
      </CardBody>
      {collecting && (
        <DriverCollectionDialog
          branchId={branchId}
          onClose={() => setCollecting(false)}
          onDone={() => {
            setCollecting(false);
            queryClient.invalidateQueries({ queryKey: ["delivery"] });
            queryClient.invalidateQueries({ queryKey: ["orders"] });
          }}
        />
      )}
      {viewing && (
        <OrderDetailsDialog
          order={viewing}
          statusLabel={STAGE_LABELS[tracked.get(viewing.id)?.stage ?? stageOf(viewing)]}
          describeOrderLine={describeOrderLine}
          onEdit={
            canEditOrders && onEditOrder && canEditOrder(viewing)
              ? () => {
                  onEditOrder(viewing);
                  setViewing(null);
                }
              : undefined
          }
          onCancel={
            canCancelOrders && isCancellable(viewing)
              ? () => {
                  setCancelling(viewing);
                  setViewing(null);
                }
              : undefined
          }
          onClose={() => setViewing(null)}
          note={
            canEditOrders && viewing.status === "preparing" && !canEditOrder(viewing)
              ? "المطبخ جهّز الأوردر ده خلاص، فمينفعش يتعدّل. لو محتاج يتلغي كلّم المحاسب."
              : undefined
          }
        />
      )}
      {cancelling && (
        <CancelOrderDialog
          order={cancelling}
          onClose={() => setCancelling(null)}
          onCancelled={() => {
            setCancelling(null);
            queryClient.invalidateQueries({ queryKey: ["orders"] });
          }}
        />
      )}
    </Card>
  );
}

// نفس منطق مرحلة المتابعة (order-tracking-stage) للطلبات اللي مش راجعة من /orders/tracking
function stageOf(order: Order): TrackingStage {
  if (order.status === "cancelled") return "cancelled";
  if (order.status === "completed") return "collected";
  if (order.status === "out_for_delivery") return "on_the_way";
  if (order.kitchenStatus === "READY") return "ready";
  if (order.kitchenStatus === "PREPARING") return "preparing";
  return "not_started";
}

function earliestDeliveryDay(orders: Order[]): string | null {
  const times = orders.filter((o) => o.orderType === "delivery").map((o) => new Date(o.createdAt ?? "").getTime()).filter(Number.isFinite);
  if (times.length === 0) return null;
  // يوم قبلها احتياطي لفرق التوقيت بين UTC ويوم الشغل
  return new Date(Math.min(...times) - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// أوردر معدّل لسه شغّال: بيظهر بالأحمر علشان محدش يحضّر القديم
function isLiveEdit(order: Order): boolean {
  return !!order.editedFromOrderId && order.status !== "cancelled";
}

function OrderTypeBadges({ order }: { order: Order }) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {order.orderNumber ? <span className={`me-1 text-base font-bold ${isLiveEdit(order) ? "text-red-700" : "text-slate-900"}`}>#{order.orderNumber}</span> : null}
      {isLiveEdit(order) && <Badge tone="danger">✏️ معدّل</Badge>}
      <Badge tone="neutral">{orderTypeLabel(order.orderType)}</Badge>
      {order.source && order.source !== "pos" && (
        <Badge tone="info" data-testid="order-source-badge">{labelOf(SOURCE_LABELS, order.source)}</Badge>
      )}
    </div>
  );
}

function OrderContents({ order, describeOrderLine }: { order: Order; describeOrderLine: (line: OrderLine) => string }) {
  const showWebsiteCustomer = (order.source === "website" || order.source === "callcenter") && (order.customerName || order.customerPhone);
  return (
    <>
      {order.items.map((line) => `${describeOrderLine(line)} × ${line.quantity}`).join("، ")}
      {showWebsiteCustomer && (
        <p className="mt-1 text-xs text-slate-500">
          {order.customerName} <span dir="ltr">{order.customerPhone}</span>
          {order.addressDetails && ` · ${order.addressDetails}`}
        </p>
      )}
      {order.customerNotes && <p className="mt-1 text-xs font-semibold text-amber-700">📝 {order.customerNotes}</p>}
      {order.expectedDeliveryAt && <p className="mt-1 text-xs font-semibold text-sky-700">🕒 التوصيل المتوقع {formatClock(order.expectedDeliveryAt)}</p>}
      {order.status === "cancelled" && order.cancellationReason && (
        <p className="mt-1 text-xs font-semibold text-red-700">سبب الإلغاء: {order.cancellationReason}</p>
      )}
    </>
  );
}

function useIncomingOrders(orders: Order[] | undefined) {
  const { user } = useAuth();
  const [watchingSince] = useState(() => Date.now() - CLOCK_SKEW_MARGIN_MS);
  const alerted = useRef<Set<string> | null>(null);
  const [count, setCount] = useState(0);
  const [editedNumbers, setEditedNumbers] = useState<string[]>([]);

  useEffect(() => {
    if (!orders) return;
    if (!alerted.current) {
      alerted.current = new Set(orders.map((o) => o.id));
      return;
    }
    const seen = alerted.current;
    const incoming = orders.filter(
      (o) =>
        !seen.has(o.id) &&
        o.createdBy !== user?.id &&
        o.createdAt !== undefined &&
        new Date(o.createdAt).getTime() > watchingSince
    );
    if (incoming.length === 0) return;
    incoming.forEach((o) => seen.add(o.id));
    const edited = incoming.filter((o) => o.editedFromOrderId);
    if (edited.length > 0) {
      setEditedNumbers((current) => [...current, ...edited.map((o) => (o.orderNumber ? `#${o.orderNumber}` : ""))]);
      playEditedOrderAlert();
    }
    const fresh = incoming.length - edited.length;
    if (fresh > 0) {
      setCount((c) => c + fresh);
      if (edited.length === 0) playNewOrderChime();
    }
  }, [orders, user?.id, watchingSince]);

  return { count, editedNumbers, dismiss: () => setCount(0), dismissEdited: () => setEditedNumbers([]) };
}

