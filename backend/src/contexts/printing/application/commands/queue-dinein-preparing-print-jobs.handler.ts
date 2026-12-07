import { Injectable } from "@nestjs/common";
import { QueueOrderCreationPrintJobsHandler } from "./queue-order-creation-print-jobs.handler";
import type { KitchenStatusAdvancedEvent } from "../../../orders/domain/events/kitchen-status-advanced.event";

// لحظة قبول طلب جاي من برّه (NEW -> PREPARING) من الكاشير أو شاشة المطبخ: نفس طباعة "الطلب اتقبل"
// بالظبط لأي نوع طلب (صالة/تيك أواي/دليفري) - تذكرة التحضير بتطلع على برنتر المطبخ فورًا
@Injectable()
export class QueueDineinPreparingPrintJobsHandler {
  constructor(private readonly acceptedPrinter: QueueOrderCreationPrintJobsHandler) {}

  async handle(event: KitchenStatusAdvancedEvent): Promise<void> {
    if (event.kitchenStatus !== "PREPARING") return;
    await this.acceptedPrinter.printAccepted(event.orderId);
  }
}
