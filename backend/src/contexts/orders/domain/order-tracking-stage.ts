import type { KitchenStatus, OrderStatus } from "./order.aggregate";

export const TRACKING_STAGES = ["not_started", "preparing", "ready", "on_the_way", "collected", "cancelled"] as const;
export type TrackingStage = (typeof TRACKING_STAGES)[number];

export const TRACKING_LATE_AFTER_MINUTES = 45;

const DISPATCHED_ASSIGNMENT_STATUSES: readonly string[] = ["OUT_FOR_DELIVERY", "DELIVERED"];

export function trackingStageOf(order: { status: OrderStatus | string; kitchenStatus: KitchenStatus | string; dispatchStatus?: string | null }): TrackingStage {
  if (order.status === "cancelled") return "cancelled";
  if (order.status === "completed") return "collected";
  if (order.status === "out_for_delivery") return "on_the_way";
  if (order.dispatchStatus && DISPATCHED_ASSIGNMENT_STATUSES.includes(order.dispatchStatus)) return "on_the_way";
  if (order.kitchenStatus === "READY") return "ready";
  if (order.kitchenStatus === "ACCEPTED" || order.kitchenStatus === "PREPARING") return "preparing";
  return "not_started";
}

export function isActiveStage(stage: TrackingStage): boolean {
  return stage !== "collected" && stage !== "cancelled";
}
