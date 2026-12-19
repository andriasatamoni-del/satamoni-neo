import { Injectable } from "@nestjs/common";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import type { OrderRegisteredEvent } from "../../../orders/domain/events/order-registered.event";
import { AccountingPostingService } from "../services/accounting-posting.service";
import { SalePostingAccountsService } from "../services/sale-posting-accounts.service";
import { POSTING_ROLE } from "../../domain/posting-role";
import { buildSaleLines } from "../../domain/sale-posting";

// قيد البيع التلقائي، موزّع حسب القناة وطريقة الدفع - راجع domain/sale-posting.ts
@Injectable()
export class PostOrderSaleJournalEntryHandler {
  constructor(
    private readonly posting: AccountingPostingService,
    private readonly sale: SalePostingAccountsService
  ) {}

  async handle(event: OrderRegisteredEvent, opts?: { entryDate?: Date }): Promise<void> {
    if (event.total <= 0) return;

    const acc = await this.posting.requireAccounts([POSTING_ROLE.CASH, POSTING_ROLE.SALES_REVENUE], { branchId: event.branchId }, "order_sale", event.orderId);
    if (!acc) return;
    const cash = acc[POSTING_ROLE.CASH];
    const sales = acc[POSTING_ROLE.SALES_REVENUE];

    const facts = await this.sale.orderFacts(event.orderId);
    const lines = facts
      ? buildSaleLines(
          { total: event.total, discount: facts.discount, deliveryFee: facts.deliveryFee },
          {
            receiving: (await this.sale.accountFor(this.sale.receivingRole(facts), cash, event.branchId)).id,
            revenue: (await this.sale.accountFor(this.sale.revenueRole(facts), sales, event.branchId)).id,
            discounts: facts.discount > 0 ? (await this.sale.optionalAccount(POSTING_ROLE.SALES_DISCOUNTS, event.branchId))?.id ?? null : null,
            deliveryFee: facts.deliveryFee > 0 ? (await this.sale.optionalAccount(POSTING_ROLE.DELIVERY_FEE_REVENUE, event.branchId))?.id ?? null : null,
          }
        )
      : buildSaleLines({ total: event.total, discount: 0, deliveryFee: 0 }, { receiving: cash.id, revenue: sales.id, discounts: null, deliveryFee: null });

    const entry = JournalEntry.register({
      companyId: acc.companyId,
      entryDate: opts?.entryDate,
      sourceType: "order_sale",
      sourceId: event.orderId,
      branchId: event.branchId,
      description: `قيد بيع تلقائي للطلب ${event.orderId}`,
      lines,
      createdBy: event.createdBy,
    });
    await this.posting.postOnce(entry);
  }
}
