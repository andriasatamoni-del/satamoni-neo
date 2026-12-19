import type { PosCustomer, PosCustomerAddress } from "../orders/posCustomer";
import type { CartLine, Combo, MenuItem, Order } from "../orders/posTypes";

export interface DeliveryArea {
  id: string;
  name: string;
  branchId: string | null;
  deliveryFee: number;
  isActive: boolean;
}

export interface CallCenterAddress extends PosCustomerAddress {
  area?: string | null;
}

export interface CallCenterCustomer extends PosCustomer {
  addresses: CallCenterAddress[];
}

export interface DeliveryPlan {
  branchId: string;
  areaId: string;
  feeOverride: string;
  notes: string;
  expectedMinutes: string;
}

export const EXPECTED_DELIVERY_CHOICES = ["30", "45", "60", "90"] as const;

export function normalizeAreaName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export function areaForAddress(areas: readonly DeliveryArea[], address: CallCenterAddress | null | undefined): DeliveryArea | null {
  const name = address?.area ? normalizeAreaName(address.area) : "";
  if (!name) return null;
  return areas.find((area) => area.isActive && normalizeAreaName(area.name) === name) ?? null;
}

export function suggestedBranchId(area: DeliveryArea | null, branchIds: readonly string[]): string {
  return area?.branchId && branchIds.includes(area.branchId) ? area.branchId : "";
}

export function planForAddress(
  areas: readonly DeliveryArea[],
  branchIds: readonly string[],
  address: CallCenterAddress | null | undefined,
  current: DeliveryPlan
): DeliveryPlan {
  const area = areaForAddress(areas, address);
  return { ...current, areaId: area?.id ?? "", branchId: suggestedBranchId(area, branchIds) || current.branchId, feeOverride: "" };
}

export function deliveryFeeOf(areas: readonly DeliveryArea[], plan: DeliveryPlan, canOverride: boolean): number {
  if (canOverride && plan.feeOverride.trim() !== "") return Math.max(0, Number(plan.feeOverride) || 0);
  return areas.find((area) => area.id === plan.areaId)?.deliveryFee ?? 0;
}

export function expectedDeliveryAt(minutes: string, now: Date): string | undefined {
  const value = Number(minutes);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  return new Date(now.getTime() + value * 60_000).toISOString();
}

export function callCenterProblem(input: { customer: CallCenterCustomer | null; addressId: string; branchId: string; lines: readonly CartLine[] }): string | null {
  if (!input.customer) return "دوّر على العميل برقم التليفون أو سجّله الأول";
  if (input.customer.isBlocked) return "العميل ده محظور";
  if (!input.addressId) return "اختار عنوان التوصيل";
  if (!input.branchId) return "اختار الفرع اللي هيوصّل الطلب";
  if (input.lines.length === 0) return "السلة فاضية";
  return null;
}

export function buildCallCenterPayload(input: {
  customer: CallCenterCustomer;
  customerPhone: string;
  addressId: string;
  plan: DeliveryPlan;
  canOverrideFee: boolean;
  lines: readonly CartLine[];
  now: Date;
}) {
  const { plan } = input;
  const feeOverridden = input.canOverrideFee && plan.feeOverride.trim() !== "";
  return {
    branchId: plan.branchId,
    orderType: "delivery",
    source: "callcenter",
    customerId: input.customer.id,
    customerPhone: input.customerPhone || undefined,
    customerAddressId: input.addressId,
    deliveryAreaId: plan.areaId || undefined,
    deliveryFee: feeOverridden ? Math.max(0, Number(plan.feeOverride) || 0) : undefined,
    expectedDeliveryAt: expectedDeliveryAt(plan.expectedMinutes, input.now),
    customerNotes: plan.notes.trim() || undefined,
    items: input.lines.map((line) =>
      line.comboId
        ? { comboId: line.comboId, quantity: line.quantity }
        : {
            variantId: line.variantId,
            quantity: line.quantity,
            addons: line.addons.length > 0 ? line.addons.map((a) => ({ variantId: a.variantId, quantity: a.quantity })) : undefined,
            withoutIngredientIds: line.without.length > 0 ? line.without.map((w) => w.inventoryItemId) : undefined,
          }
    ),
    clientRequestId: crypto.randomUUID(),
  };
}

export function repeatOrderLines(
  order: Pick<Order, "items">,
  catalog: { items: readonly MenuItem[]; addons: readonly MenuItem[]; combos: readonly Combo[] }
): { lines: Omit<CartLine, "key">[]; skipped: number } {
  const lines: Omit<CartLine, "key">[] = [];
  let skipped = 0;
  for (const line of order.items) {
    if (line.comboId) {
      const combo = catalog.combos.find((c) => c.id === line.comboId && c.isActive && !c.onlineOnly);
      if (!combo) {
        skipped += 1;
        continue;
      }
      lines.push({ variantId: null, comboId: combo.id, itemName: combo.name, variantLabel: "", unitPrice: combo.price, quantity: line.quantity, addons: [], without: [] });
      continue;
    }
    const item = catalog.items.find((i) => i.isActive && i.variants.some((v) => v.id === line.variantId));
    const variant = item?.variants.find((v) => v.id === line.variantId);
    if (!item || !variant) {
      skipped += 1;
      continue;
    }
    const addons = line.addons.flatMap((addon) => {
      const addonItem = catalog.addons.find((a) => a.isActive && a.variants.some((v) => v.id === addon.variantId));
      const addonVariant = addonItem?.variants.find((v) => v.id === addon.variantId);
      if (!addonItem || !addonVariant) return [];
      const perUnit = Math.max(1, Math.round(addon.quantity / Math.max(line.quantity, 1)));
      return [{ variantId: addonVariant.id, name: addonItem.name, quantity: perUnit, unitPrice: addonVariant.price }];
    });
    if (addons.length < line.addons.length) skipped += line.addons.length - addons.length;
    lines.push({
      variantId: variant.id,
      comboId: null,
      itemName: item.name,
      variantLabel: variant.label,
      unitPrice: variant.price,
      quantity: line.quantity,
      addons,
      without: line.withoutIngredients ?? [],
    });
  }
  return { lines, skipped };
}
