import { Inject, Injectable } from "@nestjs/common";
import { businessDateString } from "../../../../shared/time/business-date";
import type { PageRequest } from "../../../../shared/http/list-query.dto";
import { TRACKING_LATE_AFTER_MINUTES } from "../../domain/order-tracking-stage";
import {
  ORDER_TRACKING_READER,
  type OrderTrackingFilter,
  type OrderTrackingReaderPort,
  type OrderTrackingResult,
} from "../../domain/ports/order-tracking-reader.port";

export type OrderTrackingQuery = Omit<OrderTrackingFilter, "from" | "to"> & { from?: string; to?: string };

@Injectable()
export class GetOrderTrackingHandler {
  constructor(@Inject(ORDER_TRACKING_READER) private readonly reader: OrderTrackingReaderPort) {}

  async execute(query: OrderTrackingQuery, page: PageRequest): Promise<OrderTrackingResult & { from: string; to: string; lateAfterMinutes: number }> {
    const today = businessDateString();
    const from = query.from ?? query.to ?? today;
    const to = query.to ?? (query.from ? today : from);
    const [start, end] = from <= to ? [from, to] : [to, from];
    const result = await this.reader.track({ ...query, from: start, to: end }, page);
    return { ...result, from: start, to: end, lateAfterMinutes: TRACKING_LATE_AFTER_MINUTES };
  }
}
