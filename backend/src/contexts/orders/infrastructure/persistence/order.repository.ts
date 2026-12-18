import { Inject, Injectable } from "@nestjs/common";
import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { Order, type OrderStatus, type KitchenStatus, type OrderType, type OrderSource } from "../../domain/order.aggregate";
import type { OrderListFilter, OrderRepositoryPort } from "../../domain/ports/order-repository.port";
import type { PageRequest } from "../../../../shared/http/list-query.dto";
import { businessDayRangeCondition, groupBy, inListChunks, orderByOf, paginate, searchCondition, totalOf } from "../../../../shared/database/pagination";
import { orderItems, orders } from "./orders.tables";

type OrderItemRow = typeof orderItems.$inferSelect;

@Injectable()
export class OrderRepository implements OrderRepositoryPort {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async save(order: Order): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .insert(orders)
        .values({
          id: order.id,
          branch_id: order.branchId,
          order_type: order.orderType,
          table_number: order.tableNumber,
          customer_name: order.customerName,
          customer_id: order.customerId,
          customer_phone: order.customerPhone,
          address_details: order.addressDetails,
          subtotal: order.subtotal,
          discount: order.discount,
          total: order.total,
          status: order.status,
          kitchen_status: order.kitchenStatus,
          kitchen_accepted_at: order.kitchenAcceptedAt,
          kitchen_ready_at: order.kitchenReadyAt,
          created_by: order.createdBy,
          created_at: order.createdAt,
          legacy_order_id: order.legacyOrderId,
          payment_method_id: order.paymentMethodId,
          rating_token: order.ratingToken,
          client_request_id: order.clientRequestId,
          source: order.source,
          customer_notes: order.customerNotes,
          delivery_fee: order.deliveryFee,
          delivery_area_id: order.deliveryAreaId,
          expected_delivery_at: order.expectedDeliveryAt,
          order_number: order.orderNumber,
          edited_from_order_id: order.editedFromOrderId,
          cancellation_reason: order.cancellationReason,
          cancelled_by: order.cancelledBy,
          cancelled_at: order.cancelledAt,
        })
        .onConflictDoUpdate({
          target: orders.id,
          set: {
            status: order.status,
            kitchen_status: order.kitchenStatus,
            kitchen_accepted_at: order.kitchenAcceptedAt,
            kitchen_ready_at: order.kitchenReadyAt,
            cancellation_reason: order.cancellationReason,
            cancelled_by: order.cancelledBy,
            cancelled_at: order.cancelledAt,
          },
        });

      for (const item of order.items) {
        await tx
          .insert(orderItems)
          .values({
            id: item.id,
            order_id: order.id,
            menu_item_id: item.menuItemId,
            variant_id: item.variantId,
            combo_id: item.comboId,
            quantity: item.quantity,
            unit_price: item.unitPrice,
            line_total: item.lineTotal,
            parent_order_item_id: item.parentLineId,
            without_ingredients: item.withoutIngredients,
          })
          .onConflictDoNothing({ target: orderItems.id });

      }
    });
    if (order.orderNumber === null) {
      const [row] = await this.db.select({ orderNumber: orders.order_number }).from(orders).where(eq(orders.id, order.id)).limit(1);
      order.assignOrderNumber(row?.orderNumber ?? null);
    }
  }

  async updatePaymentMethod(orderId: string, paymentMethodId: string): Promise<void> {
    await this.db.update(orders).set({ payment_method_id: paymentMethodId }).where(eq(orders.id, orderId));
  }

  async findById(id: string): Promise<Order | null> {
    const [row] = await this.db.select().from(orders).where(eq(orders.id, id)).limit(1);
    if (!row) return null;
    return this.toDomain(row, await this.loadItems(id));
  }

  async findByLegacyOrderId(legacyId: number): Promise<Order | null> {
    const [row] = await this.db.select().from(orders).where(eq(orders.legacy_order_id, legacyId)).limit(1);
    if (!row) return null;
    return this.toDomain(row, await this.loadItems(row.id));
  }

  async findByClientRequestId(clientRequestId: string): Promise<Order | null> {
    const [row] = await this.db.select().from(orders).where(eq(orders.client_request_id, clientRequestId)).limit(1);
    if (!row) return null;
    return this.toDomain(row, await this.loadItems(row.id));
  }

  async list(filter?: { branchId?: string }): Promise<Order[]> {
    const rows = await this.db
      .select()
      .from(orders)
      .where(filter?.branchId ? eq(orders.branch_id, filter.branchId) : undefined)
      .orderBy(desc(orders.created_at));
    return this.withItems(rows);
  }

  async search(filter: OrderListFilter, page?: PageRequest): Promise<{ orders: Order[]; total: number }> {
    const where = and(
      filter.branchId ? eq(orders.branch_id, filter.branchId) : undefined,
      filter.status ? eq(orders.status, filter.status) : undefined,
      filter.orderType ? eq(orders.order_type, filter.orderType) : undefined,
      filter.source ? eq(orders.source, filter.source) : undefined,
      filter.customerId ? eq(orders.customer_id, filter.customerId) : undefined,
      businessDayRangeCondition(orders.created_at, filter.from, filter.to),
      searchCondition(filter.q, orders.customer_name, orders.customer_phone, orders.table_number, sql`${orders.id}::text`)
    );
    const query = this.db
      .select()
      .from(orders)
      .where(where)
      .orderBy(...orderByOf({ createdAt: orders.created_at, total: orders.total }, filter.sort, filter.order, { key: "createdAt", order: "desc" }, orders.id))
      .$dynamic();
    const { rows, total } = await paginate(query, page, async () => totalOf(await this.db.select({ total: count() }).from(orders).where(where)));
    return { orders: await this.withItems(rows), total };
  }

  private async loadItems(orderId: string): Promise<OrderItemRow[]> {
    return (await this.loadItemsFor([orderId])).get(orderId) ?? [];
  }

  private async loadItemsFor(orderIds: string[]): Promise<Map<string, OrderItemRow[]>> {
    const byOrder = new Map<string, OrderItemRow[]>();
    if (orderIds.length === 0) return byOrder;
    const itemRows: OrderItemRow[] = [];
    for (const ids of inListChunks(orderIds)) itemRows.push(...(await this.db.select().from(orderItems).where(inArray(orderItems.order_id, ids))));
    for (const [orderId, items] of groupBy(itemRows, (i) => i.order_id)) byOrder.set(orderId, parentsFollowedByAddons(items));
    return byOrder;
  }

  private async withItems(rows: (typeof orders.$inferSelect)[]): Promise<Order[]> {
    const items = await this.loadItemsFor(rows.map((r) => r.id));
    return rows.map((row) => this.toDomain(row, items.get(row.id) ?? []));
  }

  private toDomain(row: typeof orders.$inferSelect, itemRows: OrderItemRow[]): Order {
    return Order.reconstitute(row.id, {
      branchId: row.branch_id,
      orderType: row.order_type as OrderType,
      tableNumber: row.table_number,
      customerName: row.customer_name,
      customerId: row.customer_id,
      customerPhone: row.customer_phone,
      addressDetails: row.address_details,
      items: itemRows.map((i) => ({
        id: i.id,
        menuItemId: i.menu_item_id,
        variantId: i.variant_id,
        comboId: i.combo_id,
        quantity: i.quantity,
        unitPrice: Number(i.unit_price),
        lineTotal: Number(i.line_total),
        parentLineId: i.parent_order_item_id,
        withoutIngredients: i.without_ingredients ?? [],
      })),
      subtotal: Number(row.subtotal),
      discount: Number(row.discount),
      total: Number(row.total),
      status: row.status as OrderStatus,
      kitchenStatus: row.kitchen_status as KitchenStatus,
      kitchenAcceptedAt: row.kitchen_accepted_at,
      kitchenReadyAt: row.kitchen_ready_at,
      createdBy: row.created_by,
      createdAt: row.created_at,
      legacyOrderId: row.legacy_order_id,
      paymentMethodId: row.payment_method_id,
      ratingToken: row.rating_token,
      clientRequestId: row.client_request_id,
      source: row.source as OrderSource,
      customerNotes: row.customer_notes,
      deliveryFee: Number(row.delivery_fee),
      deliveryAreaId: row.delivery_area_id,
      expectedDeliveryAt: row.expected_delivery_at,
      orderNumber: row.order_number,
      editedFromOrderId: row.edited_from_order_id,
      cancellationReason: row.cancellation_reason,
      cancelledBy: row.cancelled_by,
      cancelledAt: row.cancelled_at,
    });
  }
}

function parentsFollowedByAddons(rows: OrderItemRow[]): OrderItemRow[] {
  const addonsByParent = groupBy(rows.filter((r) => r.parent_order_item_id !== null), (r) => r.parent_order_item_id!);
  return rows.filter((r) => r.parent_order_item_id === null).flatMap((parent) => [parent, ...(addonsByParent.get(parent.id) ?? [])]);
}
