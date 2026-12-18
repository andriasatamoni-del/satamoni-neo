import type { PageRequest } from "../../../../shared/http/list-query.dto";
import type { TrackingStage } from "../order-tracking-stage";

export interface OrderTrackingFilter {
  branchId?: string;
  stage?: TrackingStage;
  driverId?: string;
  q?: string;
  orderNo?: string;
  orderType?: string;
  source?: string;
  from: string;
  to: string;
}

export interface TrackedOrderAssignment {
  id: string;
  status: string;
  driverId: string;
  driverName: string;
  driverPhone: string | null;
  assignedAt: Date;
  deliveredAt: Date | null;
  collectedAmount: number | null;
  settled: boolean;
}

export interface TrackedOrder {
  id: string;
  branchId: string;
  branchName: string | null;
  createdAt: Date;
  orderType: string;
  source: string;
  customerName: string | null;
  customerPhone: string | null;
  addressDetails: string | null;
  customerNotes: string | null;
  total: number;
  status: string;
  kitchenStatus: string;
  kitchenAcceptedAt: Date | null;
  kitchenReadyAt: Date | null;
  stage: TrackingStage;
  orderNumber: number | null;
  /** أصناف الأوردر بأسمائها (الإضافات جوه اسم الصنف) */
  items: Array<{ name: string; quantity: number }>;
  assignment: TrackedOrderAssignment | null;
}

export interface OrderTrackingResult {
  orders: TrackedOrder[];
  total: number;
  totalValue: number;
  counts: Record<TrackingStage | "all", number>;
  drivers: Array<{ id: string; name: string; branchId: string }>;
}

export interface OrderTrackingReaderPort {
  track(filter: OrderTrackingFilter, page: PageRequest): Promise<OrderTrackingResult>;
}

export const ORDER_TRACKING_READER = Symbol("ORDER_TRACKING_READER");
