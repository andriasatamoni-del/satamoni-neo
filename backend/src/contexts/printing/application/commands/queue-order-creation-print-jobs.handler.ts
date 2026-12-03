import { Injectable, Logger } from "@nestjs/common";
import { OrderPrintDataBuilder } from "../services/order-print-data.builder";
import { PrintJobQueuer } from "../services/print-job-queuer.service";
import { KitchenTicketDispatcher } from "../services/kitchen-ticket-dispatcher.service";
import { buildCustomerReceipt, buildKitchenSummary, buildDeliverySummary } from "../../infrastructure/print-templates";
import type { OrderRegisteredEvent } from "../../../orders/domain/events/order-registered.event";

// الطباعة بتحصل لحظة قبول الطلب (= بدء التحضير PREPARING):
// - طلب الكاشير بيتقبل وقت ما يتسجّل، فبيتطبع هنا مع OrderRegistered على طول.
// - طلب جاي من برّه (موقع/واتساب/كول سنتر) بيتسجّل NEW من غير طباعة، ويتطبع لما الكاشير أو شاشة المطبخ
//   يقبلوه (QueueDineinPreparingPrintJobsHandler بينادي printAccepted).
// تيك أواي: إيصال + ملخص مطبخ + تذاكر محطات. دليفري: ملخص دليفري + تذاكر. صالة: تذاكر مطبخ بس
// (الفاتورة بطلب الجرسون - QueueDineinBillPrintJobHandler). مفاتيح idempotency بتمنع التكرار.
@Injectable()
export class QueueOrderCreationPrintJobsHandler {
  private readonly logger = new Logger(QueueOrderCreationPrintJobsHandler.name);

  constructor(
    private readonly orderPrintData: OrderPrintDataBuilder,
    private readonly printJobQueuer: PrintJobQueuer,
    private readonly kitchenTicketDispatcher: KitchenTicketDispatcher
  ) {}

  async handle(event: OrderRegisteredEvent): Promise<void> {
    await this.printAccepted(event.orderId, { onlyIfAccepted: true });
  }

  async printAccepted(orderId: string, opts: { onlyIfAccepted?: boolean } = {}): Promise<void> {
    const data = await this.orderPrintData.build(orderId);
    if (!data) {
      this.logger.warn(`تخطّي طباعة الطلب ${orderId} - الطلب مش موجود`);
      return;
    }
    const { order, summary, items } = data;
    if (opts.onlyIfAccepted && order.kitchenStatus === "NEW") return;

    if (order.orderType === "takeaway") {
      await this.printJobQueuer.queueForType({
        orderId: order.id, branchId: order.branchId, printType: "CUSTOMER_RECEIPT", printerType: "CASHIER",
        contentHtml: buildCustomerReceipt({ order: summary, items }),
        idempotencyKey: `order:${order.id}:type:CUSTOMER_RECEIPT`, createdBy: order.createdBy,
      });
      await this.printJobQueuer.queueForType({
        orderId: order.id, branchId: order.branchId, printType: "KITCHEN_SUMMARY", printerType: "KITCHEN",
        contentHtml: buildKitchenSummary({ order: summary, items }),
        idempotencyKey: `order:${order.id}:type:KITCHEN_SUMMARY`, createdBy: order.createdBy,
      });
      await this.kitchenTicketDispatcher.dispatch({ orderId: order.id, branchId: order.branchId, order: summary, items, createdBy: order.createdBy });
    } else if (order.orderType === "delivery") {
      await this.printJobQueuer.queueForType({
        orderId: order.id, branchId: order.branchId, printType: "DELIVERY_SUMMARY", printerType: "DELIVERY",
        contentHtml: buildDeliverySummary({ order: summary, items }),
        idempotencyKey: `order:${order.id}:type:DELIVERY_SUMMARY`, createdBy: order.createdBy,
      });
      await this.kitchenTicketDispatcher.dispatch({ orderId: order.id, branchId: order.branchId, order: summary, items, createdBy: order.createdBy });
    } else {
      await this.kitchenTicketDispatcher.dispatch({ orderId: order.id, branchId: order.branchId, order: summary, items, createdBy: order.createdBy });
    }
  }
}
