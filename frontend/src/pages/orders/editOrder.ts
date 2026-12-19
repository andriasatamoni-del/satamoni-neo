import type { OrderDraft } from "./orderDraft";
import type { CartLine, MenuItem, Order } from "./posTypes";

// بيانات الأوردر الأصلي اللي مش ظاهرة في السلة بس لازم تتبعت تاني مع الأوردر المعدّل
export interface OrderEdit {
  order: Order;
  extras: Record<string, unknown>;
}

// التعديل قبل ما المطبخ يجهّز الأوردر بس
export function canEditOrder(order: Order): boolean {
  return order.status === "preparing" && order.kitchenStatus !== "READY";
}

export function draftFromOrder(order: Order): OrderDraft {
  return {
    orderType: order.orderType,
    priceMenu: order.source === "talabat" ? "talabat" : "regular",
    tableNumber: order.tableNumber ?? "",
    customer: null,
    customerAddressId: "",
    customerName: order.customerName ?? "",
    customerPhone: order.customerPhone ?? "",
    addressDetails: order.addressDetails ?? "",
    discount: order.discount > 0 ? String(order.discount) : "",
    paymentMethodId: order.paymentMethodId ?? "",
  };
}

export function editExtras(order: Order): Record<string, unknown> {
  const extras: Record<string, unknown> = { replacesOrderId: order.id };
  if (order.orderType === "delivery") {
    if (order.customerId) extras.customerId = order.customerId;
    if (order.deliveryAreaId) extras.deliveryAreaId = order.deliveryAreaId;
    if (order.expectedDeliveryAt) extras.expectedDeliveryAt = order.expectedDeliveryAt;
  }
  if (order.customerNotes) extras.customerNotes = order.customerNotes;
  return extras;
}

export function orderToCartLines(
  order: Order,
  catalog: { items: MenuItem[]; addons: MenuItem[]; describeOrderLine: (line: Order["items"][number]) => string }
): Omit<CartLine, "key">[] {
  return order.items.map((line) => {
    if (line.comboId) {
      return { variantId: null, comboId: line.comboId, itemName: catalog.describeOrderLine(line), variantLabel: "", unitPrice: line.unitPrice, quantity: line.quantity, addons: [], without: [] };
    }
    const item = catalog.items.find((i) => i.variants.some((v) => v.id === line.variantId));
    const variant = item?.variants.find((v) => v.id === line.variantId);
    const addons = line.addons
      .filter((a) => a.variantId)
      .map((a) => ({
        variantId: a.variantId as string,
        name: catalog.addons.find((addon) => addon.id === a.menuItemId)?.name ?? "إضافة",
        // كمية الإضافة في الأوردر إجمالي على كل الكمية، في السلة بتبقى للوحدة
        quantity: Math.max(1, Math.round(a.quantity / line.quantity)),
        unitPrice: a.unitPrice,
      }));
    return {
      variantId: line.variantId,
      comboId: null,
      itemName: item?.name ?? catalog.describeOrderLine(line),
      variantLabel: variant?.label ?? "",
      unitPrice: line.unitPrice,
      quantity: line.quantity,
      addons,
      without: line.withoutIngredients ?? [],
    };
  });
}
