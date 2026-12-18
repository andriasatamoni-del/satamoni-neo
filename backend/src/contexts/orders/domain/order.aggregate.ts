import { randomUUID } from "node:crypto";
import {
  EmptyOrderError,
  InvalidKitchenStatusTransitionError,
  InvalidOrderItemError,
  OrderAlreadyFinalizedError,
  OrderCancelledError,
  CancellationReasonRequiredError,
  UnknownKitchenStatusError,
  UnknownOrderStatusError,
  UnknownOrderTypeError,
} from "./errors";

export const ORDER_TYPES = ["dinein", "takeaway", "delivery"] as const;
export type OrderType = (typeof ORDER_TYPES)[number];

export const CANCELLATION_REASON_MIN_LENGTH = 3;

export const ORDER_STATUSES = ["preparing", "out_for_delivery", "completed", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_SOURCES = ["pos", "website", "whatsapp", "talabat", "callcenter"] as const;
export type OrderSource = (typeof ORDER_SOURCES)[number];
export const POS_ORDER_SOURCES = ["pos", "talabat", "callcenter"] as const satisfies readonly OrderSource[];
// طلبات جاية من برّه الكاشير (موقع/واتساب/كول سنتر) بتبدأ NEW ومحتاجة حد يقبلها (الكاشير أو شاشة المطبخ)؛
// أي طلب الكاشير بيسجّله بنفسه يعتبر مقبول من أول لحظة فبيبدأ PREPARING ويتطبع فورًا
export const REMOTE_ORDER_SOURCES = ["website", "whatsapp", "callcenter"] as const satisfies readonly OrderSource[];
export type PosOrderSource = (typeof POS_ORDER_SOURCES)[number];

// مفيش خطوة "مقبول" في النص: قبول الطلب = بدء التحضير + طباعة تذكرة المطبخ فورًا
export const KITCHEN_STATUSES = ["NEW", "PREPARING", "READY"] as const;
export type KitchenStatus = (typeof KITCHEN_STATUSES)[number];

export interface OrderAddonInput {
  menuItemId: string;
  variantId: string;
  quantity: number;
  unitPrice: number;
}

export interface WithoutIngredient {
  inventoryItemId: string;
  name: string;
}

export interface OrderLineInput {
  menuItemId?: string | null;
  variantId?: string | null;
  comboId?: string | null;
  quantity: number;
  unitPrice: number;
  addons?: OrderAddonInput[];
  withoutIngredients?: WithoutIngredient[];
}

export interface OrderItemLine {
  id: string;
  menuItemId: string | null;
  variantId: string | null;
  comboId: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  parentLineId: string | null;
  withoutIngredients: WithoutIngredient[];
}

export interface OrderProps {
  branchId: string;
  orderType: OrderType;
  tableNumber: string | null;
  customerName: string | null;
  customerId: string | null;
  customerPhone: string | null;
  addressDetails: string | null;
  items: OrderItemLine[];
  subtotal: number;
  discount: number;
  total: number;
  status: OrderStatus;
  kitchenStatus: KitchenStatus;
  kitchenAcceptedAt: Date | null;
  kitchenReadyAt: Date | null;
  createdBy: string | null;
  createdAt: Date;
  legacyOrderId: number | null;
  paymentMethodId: string | null;
  ratingToken: string;
  clientRequestId: string | null;
  source: OrderSource;
  customerNotes: string | null;
  cancellationReason: string | null;
  cancelledBy: string | null;
  cancelledAt: Date | null;
  deliveryFee: number;
  deliveryAreaId: string | null;
  expectedDeliveryAt: Date | null;
  orderNumber?: number | null;
  editedFromOrderId?: string | null;
}

export class Order {
  private constructor(
    public readonly id: string,
    private props: OrderProps
  ) {}

  static register(input: {
    branchId: string;
    orderType: string;
    tableNumber?: string | null;
    customerName?: string | null;
    customerId?: string | null;
    customerPhone?: string | null;
    addressDetails?: string | null;
    items: OrderLineInput[];
    discount?: number;
    createdBy?: string | null;
    legacyOrderId?: number | null;
    paymentMethodId?: string | null;
    clientRequestId?: string | null;
    source?: OrderSource;
    customerNotes?: string | null;
    deliveryFee?: number;
    deliveryAreaId?: string | null;
    expectedDeliveryAt?: Date | null;
  }): Order {
    if (!ORDER_TYPES.includes(input.orderType as OrderType)) throw new UnknownOrderTypeError(input.orderType);
    if (input.items.length === 0) throw new EmptyOrderError();

    const items: OrderItemLine[] = input.items.flatMap((i) => {
      const isCombo = !!i.comboId;
      if (isCombo ? i.menuItemId || i.variantId : !i.menuItemId || !i.variantId) throw new InvalidOrderItemError();
      const addons = i.addons ?? [];
      const withoutIngredients = i.withoutIngredients ?? [];
      if (isCombo && (addons.length > 0 || withoutIngredients.length > 0)) throw new InvalidOrderItemError();
      const parent: OrderItemLine = {
        id: randomUUID(),
        menuItemId: isCombo ? null : i.menuItemId!,
        variantId: isCombo ? null : i.variantId!,
        comboId: isCombo ? i.comboId! : null,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        lineTotal: roundMoney(i.quantity * i.unitPrice),
        parentLineId: null,
        withoutIngredients,
      };
      const children: OrderItemLine[] = addons.map((a) => {
        if (a.quantity <= 0) throw new InvalidOrderItemError();
        return {
          id: randomUUID(),
          menuItemId: a.menuItemId,
          variantId: a.variantId,
          comboId: null,
          quantity: a.quantity,
          unitPrice: a.unitPrice,
          lineTotal: roundMoney(a.quantity * a.unitPrice),
          parentLineId: parent.id,
          withoutIngredients: [],
        };
      });
      return [parent, ...children];
    });
    const subtotal = roundMoney(items.reduce((sum, i) => sum + i.lineTotal, 0));
    const discount = roundMoney(Math.min(Math.max(input.discount ?? 0, 0), subtotal));
    const isDelivery = input.orderType === "delivery";
    const needsAcceptance = (REMOTE_ORDER_SOURCES as readonly string[]).includes(input.source ?? "pos");
    const deliveryFee = isDelivery ? roundMoney(Math.max(input.deliveryFee ?? 0, 0)) : 0;

    return new Order(randomUUID(), {
      branchId: input.branchId,
      orderType: input.orderType as OrderType,
      tableNumber: input.tableNumber ?? null,
      customerName: input.customerName ?? null,
      customerId: input.customerId ?? null,
      customerPhone: input.customerPhone ?? null,
      addressDetails: input.addressDetails ?? null,
      items,
      subtotal,
      discount,
      total: roundMoney(subtotal - discount + deliveryFee),
      status: "preparing",
      kitchenStatus: needsAcceptance ? "NEW" : "PREPARING",
      kitchenAcceptedAt: needsAcceptance ? null : new Date(),
      kitchenReadyAt: null,
      createdBy: input.createdBy ?? null,
      createdAt: new Date(),
      legacyOrderId: input.legacyOrderId ?? null,
      paymentMethodId: input.paymentMethodId ?? null,
      ratingToken: randomUUID(),
      clientRequestId: input.clientRequestId ?? null,
      source: input.source ?? "pos",
      customerNotes: input.customerNotes?.trim() || null,
      cancellationReason: null,
      cancelledBy: null,
      cancelledAt: null,
      deliveryFee,
      deliveryAreaId: isDelivery ? (input.deliveryAreaId ?? null) : null,
      expectedDeliveryAt: input.expectedDeliveryAt ?? null,
    });
  }

  static reconstitute(id: string, props: OrderProps): Order {
    return new Order(id, props);
  }

  setStatus(status: string): void {
    if (!ORDER_STATUSES.includes(status as OrderStatus)) throw new UnknownOrderStatusError(status);
    if (this.props.status === "completed" || this.props.status === "cancelled") {
      throw new OrderAlreadyFinalizedError();
    }
    this.props.status = status as OrderStatus;
  }

  cancel(input: { reason: string; cancelledBy: string | null }): void {
    const reason = input.reason?.trim() ?? "";
    if (reason.length < CANCELLATION_REASON_MIN_LENGTH) throw new CancellationReasonRequiredError();
    this.setStatus("cancelled");
    this.props.cancellationReason = reason;
    this.props.cancelledBy = input.cancelledBy;
    this.props.cancelledAt = new Date();
  }

  advanceKitchenStatus(status: string): void {
    if (!KITCHEN_STATUSES.includes(status as KitchenStatus)) throw new UnknownKitchenStatusError(status);
    if (this.props.status === "cancelled") throw new OrderCancelledError();

    const currentIdx = KITCHEN_STATUSES.indexOf(this.props.kitchenStatus);
    const nextIdx = KITCHEN_STATUSES.indexOf(status as KitchenStatus);
    if (nextIdx !== currentIdx + 1) throw new InvalidKitchenStatusTransitionError();

    this.props.kitchenStatus = status as KitchenStatus;
    if (status === "PREPARING") this.props.kitchenAcceptedAt = new Date();
    if (status === "READY") this.props.kitchenReadyAt = new Date();
  }

  get branchId(): string { return this.props.branchId; }
  get orderType(): OrderType { return this.props.orderType; }
  get tableNumber(): string | null { return this.props.tableNumber; }
  get customerName(): string | null { return this.props.customerName; }
  get customerId(): string | null { return this.props.customerId; }
  get customerPhone(): string | null { return this.props.customerPhone; }
  get addressDetails(): string | null { return this.props.addressDetails; }
  get items(): readonly OrderItemLine[] { return this.props.items; }
  get topLevelItems(): readonly OrderItemLine[] { return this.props.items.filter((i) => i.parentLineId === null); }
  addonsOf(lineId: string): readonly OrderItemLine[] { return this.props.items.filter((i) => i.parentLineId === lineId); }
  get subtotal(): number { return this.props.subtotal; }
  get discount(): number { return this.props.discount; }
  get total(): number { return this.props.total; }
  get status(): OrderStatus { return this.props.status; }
  get kitchenStatus(): KitchenStatus { return this.props.kitchenStatus; }
  get kitchenAcceptedAt(): Date | null { return this.props.kitchenAcceptedAt; }
  get kitchenReadyAt(): Date | null { return this.props.kitchenReadyAt; }
  get createdBy(): string | null { return this.props.createdBy; }
  get createdAt(): Date { return this.props.createdAt; }
  get legacyOrderId(): number | null { return this.props.legacyOrderId; }
  get orderNumber(): number | null { return this.props.orderNumber ?? null; }
  /** الرقم المسلسل بيتحدد في الداتابيز وقت الحفظ (trigger)، والريبو بيرجّعه هنا */
  assignOrderNumber(orderNumber: number | null): void { this.props.orderNumber = orderNumber; }
  get editedFromOrderId(): string | null { return this.props.editedFromOrderId ?? null; }
  markAsEditOf(orderId: string): void { this.props.editedFromOrderId = orderId; }
  get paymentMethodId(): string | null { return this.props.paymentMethodId; }
  get ratingToken(): string { return this.props.ratingToken; }
  get clientRequestId(): string | null { return this.props.clientRequestId; }
  get source(): OrderSource { return this.props.source; }
  get customerNotes(): string | null { return this.props.customerNotes; }
  get cancellationReason(): string | null { return this.props.cancellationReason; }
  get cancelledBy(): string | null { return this.props.cancelledBy; }
  get cancelledAt(): Date | null { return this.props.cancelledAt; }
  get deliveryFee(): number { return this.props.deliveryFee; }
  get deliveryAreaId(): string | null { return this.props.deliveryAreaId; }
  get expectedDeliveryAt(): Date | null { return this.props.expectedDeliveryAt; }
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}
