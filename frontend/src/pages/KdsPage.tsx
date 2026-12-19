import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "../shared/api/client";
import { useOrderLiveUpdates } from "../shared/api/orderLiveUpdates";
import { useAuth } from "../shared/auth/AuthContext";
import { PERMISSION } from "../shared/auth/permissions";
import { can } from "../shared/auth/roles";
import { useBranchOptions } from "../shared/auth/useBranchOptions";
import { PageHeader } from "../shared/ui/PageHeader";
import { Card, CardBody } from "../shared/ui/Card";
import { Button } from "../shared/ui/Button";
import { Field, Select } from "../shared/ui/Field";
import { Badge } from "../shared/ui/Badge";
import { EmptyState } from "../shared/ui/Table";
import { playEditedOrderAlert } from "../shared/sound/chimes";

interface Branch { id: string; name: string; }
interface MenuItemVariant { id: string; label: string; price: number; }
interface MenuItem { id: string; name: string; variants: MenuItemVariant[]; }
interface OrderLineAddon { menuItemId: string | null; quantity: number; }
interface OrderLine { menuItemId: string | null; variantId: string | null; comboId?: string | null; quantity: number; addons?: OrderLineAddon[]; withoutIngredients?: { inventoryItemId: string; name: string }[]; }
interface Combo { id: string; name: string; }
interface KdsOrder {
  id: string;
  orderType: string;
  tableNumber: string | null;
  items: OrderLine[];
  kitchenStatus: "NEW" | "PREPARING" | "READY";
  kitchenAcceptedAt: string | null;
  kitchenReadyAt: string | null;
  createdAt: string;
  source?: string;
  customerNotes?: string | null;
  orderNumber?: number | null;
  editedFromOrderId?: string | null;
}

const KITCHEN_STATUSES = ["NEW", "PREPARING", "READY"] as const;
const COLUMN_LABELS: Record<string, string> = { NEW: "جديد (مستني قبول)", PREPARING: "بيتحضّر", READY: "جاهز" };
const NEXT_ACTION_LABEL: Record<string, string> = { NEW: "قبول وطباعة", PREPARING: "جاهز" };
const NEXT_STATUS: Record<string, string> = { NEW: "PREPARING", PREPARING: "READY" };
const ORDER_TYPE_LABELS: Record<string, string> = { dinein: "صالة", takeaway: "تيك أواي", delivery: "دليفري" };

function waitTone(referenceIso: string, now: number): "green" | "orange" | "red" {
  const minutes = (now - new Date(referenceIso).getTime()) / 60000;
  if (minutes < 10) return "green";
  if (minutes < 20) return "orange";
  return "red";
}

const TONE_CLASSES: Record<string, string> = {
  green: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200",
  orange: "bg-amber-50 text-amber-700 ring-1 ring-amber-200",
  red: "bg-red-50 text-red-700 ring-1 ring-red-200",
};

export function KdsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canSeeCatalog = can(user, PERMISSION.CATALOG_ITEMS_VIEW, PERMISSION.CATALOG_ITEMS_MANAGE);
  const canAdvance = can(user, PERMISSION.KITCHEN_ADVANCE);
  const { branches, canListBranches } = useBranchOptions<Branch>();
  const [branchId, setBranchId] = useState(user?.branchId ?? "");
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!branchId && branches.length) setBranchId(branches[0].id);
  }, [branchId, branches]);

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(interval);
  }, []);

  const menuItemsQuery = useQuery({
    queryKey: ["catalog", "items", "all"],
    queryFn: () => apiRequest<MenuItem[]>("/catalog/items?kind=all"),
    enabled: canSeeCatalog,
  });
  const combosQuery = useQuery({
    queryKey: ["catalog", "combos"],
    queryFn: () => apiRequest<Combo[]>("/catalog/combos"),
    enabled: canSeeCatalog,
  });
  const live = useOrderLiveUpdates(branchId || undefined, !!branchId);
  const boardQuery = useQuery({
    queryKey: ["kds-board", branchId],
    queryFn: () => apiRequest<KdsOrder[]>(`/orders/kitchen-board?branchId=${branchId}`),
    enabled: !!branchId,
    refetchInterval: live.connected ? false : 8000,
  });

  const advance = useMutation({
    mutationFn: ({ id, kitchenStatus }: { id: string; kitchenStatus: string }) =>
      apiRequest(`/orders/${id}/kitchen-status`, { method: "PATCH", body: { kitchenStatus } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["kds-board", branchId] }),
  });

  const itemLabel = (line: OrderLine) => {
    if (line.comboId) {
      const combo = combosQuery.data?.find((c) => c.id === line.comboId);
      return `${combo?.name ?? "عرض"} × ${line.quantity}`;
    }
    for (const item of menuItemsQuery.data ?? []) {
      const v = item.variants.find((v) => v.id === line.variantId);
      if (v) return `${item.name} (${v.label}) × ${line.quantity}`;
    }
    return `صنف × ${line.quantity}`;
  };

  const addonLabel = (addon: OrderLineAddon) => {
    const name = menuItemsQuery.data?.find((i) => i.id === addon.menuItemId)?.name ?? "إضافة";
    return `+ ${name} × ${addon.quantity}`;
  };

  const orders = boardQuery.data ?? [];
  const editAlert = useEditedOrdersAlert(boardQuery.data);
  const columns = KITCHEN_STATUSES.map((status) => ({ status, orders: orders.filter((o) => o.kitchenStatus === status) }));

  return (
    <div>
      <PageHeader title="شاشة المطبخ (KDS)" description="متابعة الطلبات لحظة بلحظة أثناء التحضير" />

      {editAlert.numbers.length > 0 && (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-lg border-2 border-red-500 bg-red-50 px-3 py-2 text-base font-bold text-red-800">
          <span>⚠️ اتعدّل أوردر {editAlert.numbers.join("، ")} — متحضّروش القديم، حضّروا المعدّل اللي بالأحمر</span>
          <button type="button" className="shrink-0 text-red-600 hover:text-red-900" onClick={editAlert.dismiss}>تمام</button>
        </div>
      )}

      {canListBranches && (
        <Card className="mb-6">
          <CardBody>
            <div className="max-w-xs">
              <Field label="الفرع">
                <Select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                  <option value="">اختر فرع</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </Select>
              </Field>
            </div>
          </CardBody>
        </Card>
      )}

      {!branchId ? (
        <Card><CardBody><EmptyState>اختر فرع الأول عشان تشوف طلباته</EmptyState></CardBody></Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {columns.map(({ status, orders: columnOrders }) => (
            <div key={status} className="rounded-xl bg-slate-100 p-3">
              <div className="mb-3 flex items-center justify-between px-1">
                <h3 className="text-sm font-bold text-slate-700">{COLUMN_LABELS[status]}</h3>
                <Badge tone="neutral">{columnOrders.length}</Badge>
              </div>
              <div className="space-y-3">
                {columnOrders.map((order) => {
                  const referenceIso = order.kitchenAcceptedAt ?? order.createdAt;
                  const tone = waitTone(referenceIso, now);
                  return (
                    <Card key={order.id} className={order.editedFromOrderId ? "border-2 border-red-500 bg-red-50 shadow-sm" : "shadow-sm"}>
                      <CardBody className="space-y-2">
                        {order.editedFromOrderId && (
                          <p className="rounded-md bg-red-600 px-2 py-1 text-xs font-bold text-white">
                            ⚠️ أوردر معدّل — النسخة القديمة اتلغت، حضّر ده بس
                          </p>
                        )}
                        <div className="flex items-center justify-between">
                          <div className="flex flex-wrap gap-1">
                            {order.orderNumber ? <span className={`text-base font-bold ${order.editedFromOrderId ? "text-red-700" : "text-slate-900"}`}>#{order.orderNumber}</span> : null}
                            <Badge tone="neutral">
                              {ORDER_TYPE_LABELS[order.orderType] ?? order.orderType}
                              {order.tableNumber ? ` - طاولة ${order.tableNumber}` : ""}
                            </Badge>
                            {order.source === "website" && <Badge tone="info">أونلاين</Badge>}
                            {order.source === "callcenter" && <Badge tone="info">كول سنتر</Badge>}
                          </div>
                          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONE_CLASSES[tone]}`}>
                            {Math.max(0, Math.floor((now - new Date(referenceIso).getTime()) / 60000))} د
                          </span>
                        </div>
                        <ul className="space-y-0.5 text-sm text-slate-700">
                          {order.items.map((line, i) => (
                            <li key={i}>
                              {itemLabel(line)}
                              {line.withoutIngredients && line.withoutIngredients.length > 0 && (
                                <p className="ms-3 border-s-2 border-red-200 ps-2 text-xs font-bold text-red-600">
                                  بدون {line.withoutIngredients.map((ingredient) => ingredient.name).join("، ")}
                                </p>
                              )}
                              {line.addons && line.addons.length > 0 && (
                                <ul className="ms-3 border-s-2 border-brand-200 ps-2 text-xs font-semibold text-brand-700">
                                  {line.addons.map((addon, j) => <li key={j}>{addonLabel(addon)}</li>)}
                                </ul>
                              )}
                            </li>
                          ))}
                        </ul>
                        {order.customerNotes && (
                          <p className="rounded-md bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800">📝 {order.customerNotes}</p>
                        )}
                        {status !== "READY" && canAdvance && (
                          <Button
                            size="sm"
                            className="w-full"
                            disabled={advance.isPending}
                            onClick={() => advance.mutate({ id: order.id, kitchenStatus: NEXT_STATUS[status] })}
                          >
                            {NEXT_ACTION_LABEL[status]}
                          </Button>
                        )}
                      </CardBody>
                    </Card>
                  );
                })}
                {columnOrders.length === 0 && <p className="px-1 text-center text-xs text-slate-400">مفيش طلبات هنا</p>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// أول تحميل للشاشة مش بيرن، بعد كده أي أوردر معدّل جديد بيرن ويظهر تنبيه أحمر
function useEditedOrdersAlert(orders: KdsOrder[] | undefined) {
  const seen = useRef<Set<string> | null>(null);
  const [numbers, setNumbers] = useState<string[]>([]);
  useEffect(() => {
    if (!orders) return;
    if (!seen.current) {
      seen.current = new Set(orders.map((o) => o.id));
      return;
    }
    const known = seen.current;
    const edited = orders.filter((o) => !known.has(o.id) && o.editedFromOrderId);
    orders.forEach((o) => known.add(o.id));
    if (edited.length === 0) return;
    setNumbers((current) => [...current, ...edited.map((o) => (o.orderNumber ? `#${o.orderNumber}` : ""))]);
    playEditedOrderAlert();
  }, [orders]);
  return { numbers, dismiss: () => setNumbers([]) };
}
