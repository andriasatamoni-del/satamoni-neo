import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "../shared/api/client";
import { errorMessage } from "../shared/api/errorMessage";
import { useAuth } from "../shared/auth/AuthContext";
import { PERMISSION } from "../shared/auth/permissions";
import { can } from "../shared/auth/roles";
import { Button } from "../shared/ui/Button";
import { Card, CardBody, CardHeader, CardTitle } from "../shared/ui/Card";
import { PageHeader } from "../shared/ui/PageHeader";
import { CartLineRow } from "./orders/CartPanel";
import { ItemPickerDialog } from "./orders/ItemPickerDialog";
import { MenuBrowser } from "./orders/MenuBrowser";
import { needsOptionPicker, sellableAddons, sellableVariants } from "./orders/menuPricing";
import { defaultAddressId } from "./orders/posCustomer";
import { formatPrice } from "./orders/posLabels";
import type { MenuItem, Order } from "./orders/posTypes";
import { useCart } from "./orders/useCart";
import { usePosBranches } from "./orders/usePosBranches";
import { usePosCatalog } from "./orders/usePosCatalog";
import { CustomerCard } from "./callcenter/CustomerCard";
import { DeliveryPlanCard } from "./callcenter/DeliveryPlanCard";
import { PhoneLookupCard } from "./callcenter/PhoneLookupCard";
import {
  areaForAddress,
  buildCallCenterPayload,
  callCenterProblem,
  deliveryFeeOf,
  planForAddress,
  repeatOrderLines,
  suggestedBranchId,
  type CallCenterCustomer,
  type DeliveryArea,
  type DeliveryPlan,
} from "./callcenter/callCenterOrder";

const EMPTY_PLAN: DeliveryPlan = { branchId: "", areaId: "", feeOverride: "", notes: "", expectedMinutes: "45" };
const NO_AREAS: DeliveryArea[] = [];

export function CallCenterPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canOverrideFee = can(user, PERMISSION.ORDERS_DELIVERY_FEE_OVERRIDE);
  const canRegisterCustomers = can(user, PERMISSION.CUSTOMERS_MANAGE);
  const canSeeComplaints = can(user, PERMISSION.CRM_COMPLAINTS_VIEW);

  const { branches } = usePosBranches();
  const branchIds = useMemo(() => branches.map((b) => b.id), [branches]);
  const catalog = usePosCatalog(true);
  const cart = useCart();
  const areasQuery = useQuery({ queryKey: ["delivery-areas"], queryFn: () => apiRequest<DeliveryArea[]>("/delivery-areas") });
  const areas = areasQuery.data ?? NO_AREAS;

  const [customer, setCustomer] = useState<CallCenterCustomer | null>(null);
  const [phone, setPhone] = useState("");
  const [addressId, setAddressId] = useState("");
  const [plan, setPlan] = useState<DeliveryPlan>(EMPTY_PLAN);
  const [pickerItem, setPickerItem] = useState<MenuItem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const selectedAddress = customer?.addresses.find((a) => a.id === addressId) ?? null;
  const suggestion = suggestedBranchId(areaForAddress(areas, selectedAddress) ?? areas.find((a) => a.id === plan.areaId) ?? null, branchIds);
  const deliveryFee = deliveryFeeOf(areas, plan, canOverrideFee);
  const areaFee = areas.find((a) => a.id === plan.areaId)?.deliveryFee ?? 0;
  const problem = callCenterProblem({ customer, addressId, branchId: plan.branchId, lines: cart.lines });

  function selectAddress(nextCustomer: CallCenterCustomer, nextAddressId: string) {
    setAddressId(nextAddressId);
    const address = nextCustomer.addresses.find((a) => a.id === nextAddressId);
    setPlan((current) => planForAddress(areas, branchIds, address, current));
  }

  function selectCustomer(next: CallCenterCustomer, nextPhone: string) {
    setCustomer(next);
    setPhone(nextPhone);
    setNotice(null);
    selectAddress(next, defaultAddressId(next));
  }

  function resetCall() {
    setCustomer(null);
    setPhone("");
    setAddressId("");
    setPlan(EMPTY_PLAN);
    cart.clear();
  }

  function repeat(order: Order) {
    const { lines, skipped } = repeatOrderLines(order, catalog);
    cart.addLines(lines);
    setNotice(skipped > 0 ? `اتضاف ${lines.length} صنف، و${skipped} مش متاح دلوقتي في المنيو` : null);
  }

  function handleItemClick(item: MenuItem) {
    const variants = sellableVariants(item, "regular");
    if (variants.length === 0) return;
    const hasOptions =
      needsOptionPicker(item, "regular") ||
      sellableAddons(catalog.addons, "regular").length > 0 ||
      variants.some((variant) => catalog.removableIngredientsOf(variant.id).length > 0);
    if (hasOptions) setPickerItem(item);
    else cart.addItem(item, variants[0]);
  }

  const submit = useMutation({
    mutationFn: () =>
      apiRequest<Order>("/orders", {
        method: "POST",
        body: buildCallCenterPayload({ customer: customer!, customerPhone: phone, addressId, plan, canOverrideFee, lines: cart.lines, now: new Date() }),
      }),
    onSuccess: (order) => {
      const branch = branches.find((b) => b.id === order.branchId)?.name ?? "الفرع";
      resetCall();
      setNotice(`✅ الطلب اتسجّل واتبعت لـ${branch} — الإجمالي ${formatPrice(order.total)}`);
      queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!problem) submit.mutate();
  }

  return (
    <div>
      <PageHeader title="الكول سنتر" description="استقبال طلبات التليفون وتوجيهها للفرع اللي هيوصّلها" />

      {notice && <p className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800" role="status">{notice}</p>}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[380px_minmax(0,1fr)_360px]">
        <div className="space-y-4">
          {customer ? (
            <CustomerCard
              customer={customer}
              phone={phone}
              addressId={addressId}
              areas={areas}
              branchName={(id) => branches.find((b) => b.id === id)?.name ?? "—"}
              canSeeComplaints={canSeeComplaints}
              canAddAddress={canRegisterCustomers}
              describeOrderLine={catalog.describeOrderLine}
              onAddressChange={(id) => selectAddress(customer, id)}
              onCustomerUpdated={(updated, id) => {
                setCustomer(updated);
                selectAddress(updated, id);
              }}
              onRepeat={repeat}
              onClear={resetCall}
            />
          ) : (
            <PhoneLookupCard areaNames={areas.filter((a) => a.isActive).map((a) => a.name)} canRegister={canRegisterCustomers} onSelect={selectCustomer} />
          )}
          {customer && (
            <DeliveryPlanCard
              plan={plan}
              branches={branches}
              areas={areas}
              suggestedBranchId={suggestion}
              areaFee={areaFee}
              canOverrideFee={canOverrideFee}
              onChange={(patch) => setPlan((current) => ({ ...current, ...patch }))}
            />
          )}
        </div>

        <MenuBrowser catalog={catalog} cart={cart} priceMenu="regular" onItemClick={handleItemClick} onComboClick={cart.addCombo} />

        <form onSubmit={handleSubmit}>
          <Card className="h-fit xl:sticky xl:top-20">
            <CardHeader>
              <CardTitle>السلة ({cart.lines.length})</CardTitle>
            </CardHeader>
            <CardBody className="space-y-3">
              <div className="max-h-80 space-y-2 overflow-y-auto">
                {cart.lines.map((line) => (
                  <CartLineRow
                    key={line.key}
                    line={line}
                    selected={cart.selectedLine?.key === line.key}
                    onSelect={() => cart.selectLine(cart.selectedLine?.key === line.key ? null : line.key)}
                    onChangeQuantity={(delta) => cart.changeQuantity(line.key, delta)}
                    onChangeAddonQuantity={(variantId, delta) => cart.changeAddonQuantity(line.key, variantId, delta)}
                    onRemove={() => cart.removeLine(line.key)}
                  />
                ))}
                {cart.lines.length === 0 && <p className="py-6 text-center text-sm text-slate-400">السلة فاضية</p>}
              </div>
              <div className="space-y-1 border-t border-slate-100 pt-3 text-sm">
                <div className="flex justify-between"><span className="text-slate-500">الأصناف</span><span className="font-semibold">{formatPrice(cart.subtotal)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">التوصيل</span><span className="font-semibold">{formatPrice(deliveryFee)}</span></div>
                <div className="flex justify-between text-base font-bold text-slate-900">
                  <span>الإجمالي</span>
                  <span data-testid="callcenter-total">{formatPrice(Math.round((cart.subtotal + deliveryFee) * 100) / 100)}</span>
                </div>
              </div>
              {submit.error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{errorMessage(submit.error)}</p>}
              <Button type="submit" className="w-full" disabled={!!problem || submit.isPending}>
                {submit.isPending ? "بيتسجّل..." : "تسجيل الطلب وإرساله للفرع"}
              </Button>
              {problem && <p className="text-center text-xs text-amber-600">{problem}</p>}
            </CardBody>
          </Card>
        </form>
      </div>

      {pickerItem && (
        <ItemPickerDialog
          key={pickerItem.id}
          item={pickerItem}
          categoryName={catalog.categories.find((c) => c.id === pickerItem.categoryId)?.name}
          priceMenu="regular"
          addons={sellableAddons(catalog.addons, "regular")}
          removableIngredientsOf={catalog.removableIngredientsOf}
          onClose={() => setPickerItem(null)}
          onAdd={(variant, addons, without) => {
            cart.addItem(pickerItem, variant, addons, without);
            setPickerItem(null);
          }}
        />
      )}
    </div>
  );
}
