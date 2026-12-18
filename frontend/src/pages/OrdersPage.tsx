import { useState, type FormEvent } from "react";
import { useAuth } from "../shared/auth/AuthContext";
import { PERMISSION } from "../shared/auth/permissions";
import { can } from "../shared/auth/roles";
import { PageHeader } from "../shared/ui/PageHeader";
import { Field, Select } from "../shared/ui/Field";
import { ShiftBanner } from "./orders/ShiftBanner";
import { ShiftReviewPanel } from "./orders/ShiftReviewPanel";
import { OfflineSyncBanner } from "./orders/OfflineSyncBanner";
import { MenuBrowser } from "./orders/MenuBrowser";
import { CartPanel } from "./orders/CartPanel";
import { ItemPickerDialog } from "./orders/ItemPickerDialog";
import { OrdersListCard, useOrdersListState } from "./orders/OrdersListCard";
import { PriceMenuSwitchDialog } from "./orders/PriceMenuSwitchDialog";
import { needsOptionPicker, sellableAddons, sellableVariants } from "./orders/menuPricing";
import { useOrderDraft } from "./orders/orderDraft";
import { useCart } from "./orders/useCart";
import { useCreateOrder } from "./orders/useCreateOrder";
import { errorMessage } from "../shared/api/errorMessage";
import { usePosBranches } from "./orders/usePosBranches";
import { usePosCatalog } from "./orders/usePosCatalog";
import type { MenuItem, Order, PriceMenu } from "./orders/posTypes";
import { draftFromOrder, editExtras, orderToCartLines, type OrderEdit } from "./orders/editOrder";
import { Button } from "../shared/ui/Button";

export function OrdersPage() {
  const { user } = useAuth();
  const canCreateOrders = can(user, PERMISSION.ORDERS_CREATE);
  const canManageOrders = can(user, PERMISSION.ORDERS_MANAGE);
  const canSeeCatalog = can(user, PERMISSION.CATALOG_ITEMS_VIEW, PERMISSION.CATALOG_ITEMS_MANAGE);
  const canSeePaymentMethods = can(user, PERMISSION.PAYMENT_CONTROL_VIEW, PERMISSION.ORDERS_CREATE);

  const { branches, canListBranches, defaultBranchId } = usePosBranches();
  const [branchId, setBranchId] = useState(defaultBranchId);
  const ordersList = useOrdersListState();
  const catalog = usePosCatalog(canSeeCatalog);

  const cart = useCart();
  const orderDraft = useOrderDraft();
  const [editing, setEditing] = useState<OrderEdit | null>(null);
  const createOrder = useCreateOrder(() => {
    cart.clear();
    orderDraft.resetForNextOrder();
    setEditing(null);
  });

  // التعديل = الأوردر بيتحمّل في السلة، ولما يتسجّل الأصلي بيتلغي والجديد ياخد نفس الرقم
  function startEdit(order: Order) {
    cart.clear();
    cart.addLines(orderToCartLines(order, catalog));
    orderDraft.update(draftFromOrder(order));
    if (order.branchId !== branchId) setBranchId(order.branchId);
    setEditing({ order, extras: editExtras(order) });
    createOrder.reset();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function stopEdit() {
    cart.clear();
    orderDraft.resetForNextOrder();
    setEditing(null);
  }
  const [pickerItem, setPickerItem] = useState<MenuItem | null>(null);
  const [pendingPriceMenu, setPendingPriceMenu] = useState<PriceMenu | null>(null);
  const { priceMenu } = orderDraft.draft;

  function handleItemClick(item: MenuItem) {
    const variants = sellableVariants(item, priceMenu);
    if (variants.length === 0) return;
    const hasOptions =
      needsOptionPicker(item, priceMenu) ||
      sellableAddons(catalog.addons, priceMenu).length > 0 ||
      variants.some((variant) => catalog.removableIngredientsOf(variant.id).length > 0);
    if (hasOptions) setPickerItem(item);
    else cart.addItem(item, variants[0]);
  }

  function handlePriceMenuChange(next: PriceMenu) {
    if (cart.lines.length > 0) setPendingPriceMenu(next);
    else orderDraft.update({ priceMenu: next });
  }

  function confirmPriceMenuSwitch(next: PriceMenu) {
    cart.clear();
    orderDraft.update({ priceMenu: next });
    setPendingPriceMenu(null);
  }

  function handleBranchChange(id: string) {
    setBranchId(id);
    ordersList.setPage(1);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    createOrder.mutate({ branchId, draft: orderDraft.draft, lines: cart.lines, extras: editing?.extras });
  }

  return (
    <div>
      <PageHeader title="الطلبات (POS)" description="تسجيل ومتابعة طلبات البيع" />

      <ShiftBanner />
      <ShiftReviewPanel />
      <OfflineSyncBanner />

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="الفرع">
          <Select value={branchId} onChange={(e) => handleBranchChange(e.target.value)}>
            {canListBranches && <option value="">كل الفروع</option>}
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        </Field>
      </div>

      {canCreateOrders && editing && (
        <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-sky-50 px-3 py-2 text-sm font-bold text-sky-800">
          <span>
            بتعدّل الأوردر {editing.order.orderNumber ? `#${editing.order.orderNumber}` : ""} — شيل أو زوّد أصناف من السلة. الحفظ هيلغي الأوردر القديم ويسجّل المعدّل بنفس الرقم.
          </span>
          <Button size="sm" variant="secondary" type="button" onClick={stopEdit}>إلغاء التعديل</Button>
        </div>
      )}

      {canCreateOrders && (
        <form onSubmit={handleSubmit}>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
            <MenuBrowser
              catalog={catalog}
              cart={cart}
              priceMenu={priceMenu}
              onPriceMenuChange={handlePriceMenuChange}
              onItemClick={handleItemClick}
              onComboClick={cart.addCombo}
            />
            <CartPanel
              cart={cart}
              draft={orderDraft.draft}
              onDraftChange={orderDraft.update}
              canChoosePaymentMethod={canSeePaymentMethods}
              branchSelected={branchId !== ""}
              isSubmitting={createOrder.isPending}
              error={errorMessage(createOrder.error)}
              submitLabel={editing ? "حفظ التعديل" : undefined}
            />
          </div>
        </form>
      )}

      {pickerItem && (
        <ItemPickerDialog
          key={pickerItem.id}
          item={pickerItem}
          categoryName={catalog.categories.find((c) => c.id === pickerItem.categoryId)?.name}
          priceMenu={priceMenu}
          addons={sellableAddons(catalog.addons, priceMenu)}
          removableIngredientsOf={catalog.removableIngredientsOf}
          onClose={() => setPickerItem(null)}
          onAdd={(variant, addons, without) => {
            cart.addItem(pickerItem, variant, addons, without);
            setPickerItem(null);
          }}
        />
      )}

      {pendingPriceMenu && (
        <PriceMenuSwitchDialog
          priceMenu={pendingPriceMenu}
          onConfirm={() => confirmPriceMenuSwitch(pendingPriceMenu)}
          onClose={() => setPendingPriceMenu(null)}
        />
      )}

      <OrdersListCard
        listState={ordersList}
        branchId={branchId}
        canManageOrders={canManageOrders}
        describeOrderLine={catalog.describeOrderLine}
        onEditOrder={canCreateOrders ? startEdit : undefined}
      />
    </div>
  );
}
