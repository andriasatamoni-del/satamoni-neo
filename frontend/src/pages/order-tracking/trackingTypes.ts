export const TRACKING_STAGES = ["not_started", "preparing", "ready", "on_the_way", "collected", "cancelled"] as const;
export type TrackingStage = (typeof TRACKING_STAGES)[number];

export interface TrackedOrderAssignment {
  id: string;
  status: string;
  driverId: string;
  driverName: string;
  driverPhone: string | null;
  assignedAt: string;
  deliveredAt: string | null;
  collectedAmount: number | null;
  settled: boolean;
}

export interface TrackedOrder {
  id: string;
  branchId: string;
  branchName: string | null;
  createdAt: string;
  orderType: string;
  source: string;
  customerName: string | null;
  customerPhone: string | null;
  addressDetails: string | null;
  customerNotes: string | null;
  total: number;
  status: string;
  kitchenStatus: string;
  kitchenAcceptedAt: string | null;
  kitchenReadyAt: string | null;
  stage: TrackingStage;
  orderNumber?: number | null;
  items?: Array<{ name: string; quantity: number }>;
  assignment: TrackedOrderAssignment | null;
}

export interface OrderTrackingResponse {
  items: TrackedOrder[];
  total: number;
  limit: number;
  offset: number;
  totalValue: number;
  counts: Record<TrackingStage | "all", number>;
  drivers: Array<{ id: string; name: string; branchId: string }>;
  from: string;
  to: string;
  lateAfterMinutes: number;
}

export const STAGE_TABS: ReadonlyArray<{ key: TrackingStage | "all"; label: string }> = [
  { key: "not_started", label: "لم يتم التحضير" },
  { key: "preparing", label: "تحت التحضير" },
  { key: "ready", label: "جاهز" },
  { key: "on_the_way", label: "في الطريق" },
  { key: "collected", label: "اتحصل واتقفل" },
  { key: "cancelled", label: "ملغي" },
  { key: "all", label: "الكل" },
];

export const STAGE_LABELS: Record<TrackingStage, string> = {
  not_started: "لم يتم التحضير",
  preparing: "تحت التحضير",
  ready: "جاهز",
  on_the_way: "في الطريق",
  collected: "اتحصل",
  cancelled: "ملغي",
};

export const STAGE_TONES: Record<TrackingStage, "neutral" | "info" | "warning" | "success" | "danger" | "brand"> = {
  not_started: "neutral",
  preparing: "warning",
  ready: "brand",
  on_the_way: "info",
  collected: "success",
  cancelled: "danger",
};
