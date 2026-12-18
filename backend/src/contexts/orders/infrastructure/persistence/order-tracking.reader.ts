import { Inject, Injectable } from "@nestjs/common";
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { combos, menuItemVariants, menuItems } from "../../../catalog/infrastructure/persistence/catalog.tables";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { businessDayRangeCondition, escapeLike, searchCondition } from "../../../../shared/database/pagination";
import type { PageRequest } from "../../../../shared/http/list-query.dto";
import { branches } from "../../../branches/infrastructure/persistence/branches.tables";
import { deliveryAssignments, drivers } from "../../../delivery/infrastructure/persistence/delivery.tables";
import { orderItems, orders } from "./orders.tables";
import { TRACKING_STAGES, trackingStageOf, type TrackingStage } from "../../domain/order-tracking-stage";
import type { OrderTrackingFilter, OrderTrackingReaderPort, OrderTrackingResult, TrackedOrder } from "../../domain/ports/order-tracking-reader.port";

const STAGE = sql<TrackingStage>`CASE
  WHEN ${orders.status} = 'cancelled' THEN 'cancelled'
  WHEN ${orders.status} = 'completed' THEN 'collected'
  WHEN ${orders.status} = 'out_for_delivery' OR ${deliveryAssignments.status} IN ('OUT_FOR_DELIVERY', 'DELIVERED') THEN 'on_the_way'
  WHEN ${orders.kitchen_status} = 'READY' THEN 'ready'
  WHEN ${orders.kitchen_status} = 'PREPARING' THEN 'preparing'
  ELSE 'not_started'
END`;

function orderNoCondition(orderNo: string | undefined): SQL | undefined {
  const term = orderNo?.trim().toLowerCase();
  if (!term) return undefined;
  const byId = ilike(sql`${orders.id}::text`, `${escapeLike(term)}%`);
  return /^\d{1,9}$/.test(term) ? or(byId, eq(orders.legacy_order_id, Number(term)), eq(orders.order_number, Number(term))) : byId;
}

@Injectable()
export class OrderTrackingReader implements OrderTrackingReaderPort {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async track(filter: OrderTrackingFilter, page: PageRequest): Promise<OrderTrackingResult> {
    const base = and(
      filter.branchId ? eq(orders.branch_id, filter.branchId) : undefined,
      filter.orderType ? eq(orders.order_type, filter.orderType) : undefined,
      filter.source ? eq(orders.source, filter.source) : undefined,
      filter.driverId ? eq(deliveryAssignments.driver_id, filter.driverId) : undefined,
      businessDayRangeCondition(orders.created_at, filter.from, filter.to),
      searchCondition(filter.q, orders.customer_name, orders.customer_phone, orders.address_details),
      orderNoCondition(filter.orderNo)
    );

    const stageRows = await this.db
      .select({ stage: STAGE, count: sql<string>`COUNT(*)`, value: sql<string>`COALESCE(SUM(${orders.total}), 0)` })
      .from(orders)
      .leftJoin(deliveryAssignments, eq(deliveryAssignments.order_id, orders.id))
      .where(base)
      .groupBy(STAGE);

    const counts = Object.fromEntries([...TRACKING_STAGES, "all"].map((s) => [s, 0])) as OrderTrackingResult["counts"];
    let allValue = 0;
    let stageValue = 0;
    for (const row of stageRows) {
      const count = Number(row.count);
      const value = Number(row.value);
      counts[row.stage] = count;
      counts.all += count;
      allValue += value;
      if (row.stage === filter.stage) stageValue = value;
    }

    const rows = await this.db
      .select({
        order: orders,
        branchName: branches.name,
        assignment: deliveryAssignments,
        driverName: drivers.name,
        driverPhone: drivers.phone,
      })
      .from(orders)
      .leftJoin(branches, eq(branches.id, orders.branch_id))
      .leftJoin(deliveryAssignments, eq(deliveryAssignments.order_id, orders.id))
      .leftJoin(drivers, eq(drivers.id, deliveryAssignments.driver_id))
      .where(and(base, filter.stage ? sql`${STAGE} = ${filter.stage}` : undefined))
      .orderBy(desc(orders.created_at), desc(orders.id))
      .limit(page.limit)
      .offset(page.offset);

    const driverOptions = await this.db
      .select({ id: drivers.id, name: drivers.name, branchId: drivers.branch_id })
      .from(drivers)
      .where(filter.branchId ? eq(drivers.branch_id, filter.branchId) : undefined)
      .orderBy(asc(drivers.name));

    const itemsByOrder = await this.loadItemNames(rows.map((r) => r.order.id));

    return {
      orders: rows.map((row) => ({ ...toTrackedOrder(row), items: itemsByOrder.get(row.order.id) ?? [] })),
      total: filter.stage ? counts[filter.stage] : counts.all,
      totalValue: filter.stage ? stageValue : allValue,
      counts,
      drivers: driverOptions,
    };
  }

  private async loadItemNames(orderIds: string[]): Promise<Map<string, Array<{ name: string; quantity: number }>>> {
    const result = new Map<string, Array<{ name: string; quantity: number }>>();
    if (orderIds.length === 0) return result;
    const rows = await this.db
      .select({
        id: orderItems.id,
        orderId: orderItems.order_id,
        parentId: orderItems.parent_order_item_id,
        quantity: orderItems.quantity,
        itemName: menuItems.name,
        variantLabel: menuItemVariants.label,
        comboName: combos.name,
      })
      .from(orderItems)
      .leftJoin(menuItemVariants, eq(menuItemVariants.id, orderItems.variant_id))
      .leftJoin(menuItems, eq(menuItems.id, sql`COALESCE(${orderItems.menu_item_id}, ${menuItemVariants.item_id})`))
      .leftJoin(combos, eq(combos.id, orderItems.combo_id))
      .where(inArray(orderItems.order_id, orderIds))
      .orderBy(asc(orderItems.id));
    const label = (r: (typeof rows)[number]) => r.comboName ?? (r.itemName ? (r.variantLabel ? `${r.itemName} (${r.variantLabel})` : r.itemName) : "صنف");
    const addonsByParent = new Map<string, string[]>();
    for (const r of rows) if (r.parentId) addonsByParent.set(r.parentId, [...(addonsByParent.get(r.parentId) ?? []), label(r)]);
    for (const r of rows) {
      if (r.parentId) continue;
      const addons = addonsByParent.get(r.id);
      const name = addons?.length ? `${label(r)} + ${addons.join(" + ")}` : label(r);
      result.set(r.orderId, [...(result.get(r.orderId) ?? []), { name, quantity: r.quantity }]);
    }
    return result;
  }
}

type TrackingRow = {
  order: typeof orders.$inferSelect;
  branchName: string | null;
  assignment: typeof deliveryAssignments.$inferSelect | null;
  driverName: string | null;
  driverPhone: string | null;
};

function toTrackedOrder({ order, branchName, assignment, driverName, driverPhone }: TrackingRow): TrackedOrder {
  return {
    id: order.id,
    branchId: order.branch_id,
    branchName,
    createdAt: order.created_at,
    orderType: order.order_type,
    source: order.source,
    customerName: order.customer_name,
    customerPhone: order.customer_phone,
    addressDetails: order.address_details,
    customerNotes: order.customer_notes,
    total: Number(order.total),
    status: order.status,
    kitchenStatus: order.kitchen_status,
    kitchenAcceptedAt: order.kitchen_accepted_at,
    kitchenReadyAt: order.kitchen_ready_at,
    orderNumber: order.order_number,
    items: [],
    stage: trackingStageOf({ status: order.status, kitchenStatus: order.kitchen_status, dispatchStatus: assignment?.status }),
    assignment: assignment
      ? {
          id: assignment.id,
          status: assignment.status,
          driverId: assignment.driver_id,
          driverName: driverName ?? "",
          driverPhone,
          assignedAt: assignment.assigned_at,
          deliveredAt: assignment.delivered_at,
          collectedAmount: assignment.collected_amount === null ? null : Number(assignment.collected_amount),
          settled: assignment.settlement_id !== null,
        }
      : null,
  };
}
