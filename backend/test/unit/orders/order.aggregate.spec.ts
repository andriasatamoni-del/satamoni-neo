import { Order } from "../../../src/contexts/orders/domain/order.aggregate";
import {
  CancellationReasonRequiredError,
  EmptyOrderError,
  InvalidKitchenStatusTransitionError,
  OrderAlreadyFinalizedError,
  OrderCancelledError,
  UnknownKitchenStatusError,
  UnknownOrderStatusError,
  UnknownOrderTypeError,
} from "../../../src/contexts/orders/domain/errors";

describe("Order aggregate", () => {
  it("adds the delivery fee after the discount on a delivery order", () => {
    const order = Order.register({
      branchId: "branch-1",
      orderType: "delivery",
      source: "callcenter",
      items: [{ menuItemId: "item-1", variantId: "variant-1", quantity: 2, unitPrice: 50 }],
      discount: 120,
      deliveryFee: 12.345,
      deliveryAreaId: "area-1",
    });
    expect(order.discount).toBe(100);
    expect(order.deliveryFee).toBe(12.35);
    expect(order.total).toBe(12.35);
    expect(order.deliveryAreaId).toBe("area-1");
    expect(order.source).toBe("callcenter");
  });

  it("ignores a delivery fee and area on a takeaway order", () => {
    const order = Order.register({
      branchId: "branch-1",
      orderType: "takeaway",
      items: [{ menuItemId: "item-1", variantId: "variant-1", quantity: 1, unitPrice: 50 }],
      deliveryFee: 15,
      deliveryAreaId: "area-1",
    });
    expect(order.deliveryFee).toBe(0);
    expect(order.deliveryAreaId).toBeNull();
    expect(order.total).toBe(50);
  });

  it("بيسجّل طلب صحيح ويحسب subtotal/total صح", () => {
    const order = Order.register({
      branchId: "branch-1",
      orderType: "takeaway",
      items: [
        { menuItemId: "item-1", variantId: "variant-1", quantity: 2, unitPrice: 50 },
        { menuItemId: "item-2", variantId: "variant-2", quantity: 1, unitPrice: 30 },
      ],
      discount: 10,
    });
    expect(order.subtotal).toBe(130);
    expect(order.total).toBe(120);
    expect(order.status).toBe("preparing");
    expect(order.kitchenStatus).toBe("PREPARING");
  });

  it("بيحفظ clientRequestId لو اتبعت (وضع الكاشير الأوفلاين) وبيفضل null لو معندوش", () => {
    const withId = Order.register({
      branchId: "branch-1", orderType: "takeaway",
      items: [{ menuItemId: "item-1", variantId: "variant-1", quantity: 1, unitPrice: 10 }],
      clientRequestId: "11111111-1111-4111-a111-111111111111",
    });
    expect(withId.clientRequestId).toBe("11111111-1111-4111-a111-111111111111");

    const withoutId = Order.register({
      branchId: "branch-1", orderType: "takeaway",
      items: [{ menuItemId: "item-1", variantId: "variant-1", quantity: 1, unitPrice: 10 }],
    });
    expect(withoutId.clientRequestId).toBeNull();
  });

  it("بيرفض طلب من غير أصناف", () => {
    expect(() => Order.register({ branchId: "branch-1", orderType: "takeaway", items: [] })).toThrow(EmptyOrderError);
  });

  it("بيرفض نوع طلب مش معروف", () => {
    expect(() =>
      Order.register({
        branchId: "branch-1", orderType: "ghost",
        items: [{ menuItemId: "item-1", variantId: "variant-1", quantity: 1, unitPrice: 10 }],
      })
    ).toThrow(UnknownOrderTypeError);
  });

  describe("setStatus", () => {
    it("بيرفض حالة مش معروفة", () => {
      const order = Order.register({
        branchId: "branch-1", orderType: "takeaway",
        items: [{ menuItemId: "item-1", variantId: "variant-1", quantity: 1, unitPrice: 10 }],
      });
      expect(() => order.setStatus("ghost")).toThrow(UnknownOrderStatusError);
    });

    it("بيرفض أي تعديل حالة بعد ما الطلب يتقفل (completed/cancelled)", () => {
      const order = Order.register({
        branchId: "branch-1", orderType: "takeaway",
        items: [{ menuItemId: "item-1", variantId: "variant-1", quantity: 1, unitPrice: 10 }],
      });
      order.setStatus("completed");
      expect(() => order.setStatus("cancelled")).toThrow(OrderAlreadyFinalizedError);
    });
  });

  describe("advanceKitchenStatus", () => {
    function newOrder(source: "pos" | "website" | "whatsapp" | "callcenter" | "talabat" = "website") {
      return Order.register({
        branchId: "branch-1", orderType: "takeaway", source,
        items: [{ menuItemId: "item-1", variantId: "variant-1", quantity: 1, unitPrice: 10 }],
      });
    }

    it("بيرفض حالة مطبخ مش معروفة", () => {
      expect(() => newOrder().advanceKitchenStatus("ghost")).toThrow(UnknownKitchenStatusError);
    });

    it.each(["website", "whatsapp", "callcenter"] as const)("طلب %s بيبدأ NEW ومستني قبول", (source) => {
      const order = newOrder(source);
      expect(order.kitchenStatus).toBe("NEW");
      expect(order.kitchenAcceptedAt).toBeNull();
    });

    it.each(["pos", "talabat"] as const)("طلب الكاشير (%s) بيبدأ PREPARING على طول لأنه مقبول من أول لحظة", (source) => {
      const order = newOrder(source);
      expect(order.kitchenStatus).toBe("PREPARING");
      expect(order.kitchenAcceptedAt).not.toBeNull();
    });

    it("القبول بينقل NEW لـPREPARING مباشرة (مفيش خطوة مقبول في النص) ويسجّل توقيت القبول والجاهزية", () => {
      const order = newOrder();
      order.advanceKitchenStatus("PREPARING");
      expect(order.kitchenStatus).toBe("PREPARING");
      expect(order.kitchenAcceptedAt).not.toBeNull();

      order.advanceKitchenStatus("READY");
      expect(order.kitchenStatus).toBe("READY");
      expect(order.kitchenReadyAt).not.toBeNull();
    });

    it("ACCEPTED مبقتش حالة معروفة", () => {
      expect(() => newOrder().advanceKitchenStatus("ACCEPTED")).toThrow(UnknownKitchenStatusError);
    });

    it("بيرفض تخطّي خطوة (NEW مباشرة لـREADY)", () => {
      expect(() => newOrder().advanceKitchenStatus("READY")).toThrow(InvalidKitchenStatusTransitionError);
    });

    it("بيرفض الرجوع لورا", () => {
      const order = newOrder();
      order.advanceKitchenStatus("PREPARING");
      expect(() => order.advanceKitchenStatus("NEW")).toThrow(InvalidKitchenStatusTransitionError);
    });

    it("مش مرتبطة بـstatus - بتتقدّم حتى لو الطلب completed", () => {
      const order = newOrder();
      order.setStatus("completed");
      order.advanceKitchenStatus("PREPARING");
      expect(order.kitchenStatus).toBe("PREPARING");
    });

    it("بيرفض أي تقدّم لو الطلب اتلغى", () => {
      const order = newOrder();
      order.setStatus("cancelled");
      expect(() => order.advanceKitchenStatus("PREPARING")).toThrow(OrderCancelledError);
    });
  });

  describe("piastre amounts", () => {
    it("rounds line totals, subtotal, discount and total to piastres", () => {
      const order = Order.register({
        branchId: "branch-1",
        orderType: "takeaway",
        items: [
          {
            menuItemId: "item-1",
            variantId: "variant-1",
            quantity: 3,
            unitPrice: 10.1,
            addons: [{ menuItemId: "addon-1", variantId: "addon-variant-1", quantity: 3, unitPrice: 2.2 }],
          },
          { menuItemId: "item-2", variantId: "variant-2", quantity: 1, unitPrice: 0.1 },
          { menuItemId: "item-3", variantId: "variant-3", quantity: 1, unitPrice: 0.2 },
        ],
        discount: 0.1,
      });
      expect(order.items.map((line) => line.lineTotal)).toEqual([30.3, 6.6, 0.1, 0.2]);
      expect(order.subtotal).toBe(37.2);
      expect(order.discount).toBe(0.1);
      expect(order.total).toBe(37.1);
    });
  });

  describe("cancel", () => {
    function newOrder() {
      return Order.register({ branchId: "branch-1", orderType: "takeaway", items: [{ menuItemId: "item-1", variantId: "variant-1", quantity: 1, unitPrice: 10 }] });
    }

    it("stores the trimmed reason, who cancelled and when", () => {
      const order = newOrder();
      order.cancel({ reason: "  العميل لغى  ", cancelledBy: "manager-1" });
      expect(order.status).toBe("cancelled");
      expect(order.cancellationReason).toBe("العميل لغى");
      expect(order.cancelledBy).toBe("manager-1");
      expect(order.cancelledAt).toBeInstanceOf(Date);
    });

    it("refuses an empty or too short reason and leaves the order open", () => {
      const order = newOrder();
      expect(() => order.cancel({ reason: "   ", cancelledBy: "manager-1" })).toThrow(CancellationReasonRequiredError);
      expect(() => order.cancel({ reason: "لا", cancelledBy: "manager-1" })).toThrow(CancellationReasonRequiredError);
      expect(order.status).toBe("preparing");
      expect(order.cancellationReason).toBeNull();
    });

    it("refuses a completed or already cancelled order", () => {
      const completed = newOrder();
      completed.setStatus("completed");
      expect(() => completed.cancel({ reason: "العميل لغى", cancelledBy: "m" })).toThrow(OrderAlreadyFinalizedError);
      const cancelled = newOrder();
      cancelled.cancel({ reason: "العميل لغى", cancelledBy: "m" });
      expect(() => cancelled.cancel({ reason: "سبب تاني", cancelledBy: "m" })).toThrow(OrderAlreadyFinalizedError);
      expect(cancelled.cancellationReason).toBe("العميل لغى");
    });
  });
});
