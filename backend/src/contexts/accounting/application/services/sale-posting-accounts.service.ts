import { Inject, Injectable } from "@nestjs/common";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { orders } from "../../../orders/infrastructure/persistence/orders.tables";
import { paymentMethods } from "../../../payment-control/infrastructure/persistence/payment-control.tables";
import { journalEntries, journalEntryLines } from "../../infrastructure/persistence/accounting.tables";
import type { Account } from "../../domain/account.aggregate";
import { POSTING_ROLE, type PostingRole } from "../../domain/posting-role";
import { saleReceivingRole, saleRevenueRole, type SaleChannelFacts } from "../../domain/sale-posting";
import { AccountingPostingService } from "./accounting-posting.service";

export interface OrderSaleFacts extends SaleChannelFacts {
  subtotal: number;
  discount: number;
  deliveryFee: number;
}

// بيقرا بيانات الطلب (القناة/نوع الطلب/الخصم/التوصيل/طريقة الدفع) وبيحدد حسابات قيد البيع، مع الرجوع للكاش/الإيراد العام
// لو الدور المتخصص مش متربط بحساب في دليل الشركة.
@Injectable()
export class SalePostingAccountsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly posting: AccountingPostingService
  ) {}

  async orderFacts(orderId: string): Promise<OrderSaleFacts | null> {
    const [row] = await this.db
      .select({
        source: orders.source,
        orderType: orders.order_type,
        subtotal: orders.subtotal,
        discount: orders.discount,
        deliveryFee: orders.delivery_fee,
        paymentKind: paymentMethods.kind,
        settlementChannel: paymentMethods.settlement_channel,
      })
      .from(orders)
      .leftJoin(paymentMethods, eq(paymentMethods.id, orders.payment_method_id))
      .where(eq(orders.id, orderId));
    if (!row) return null;
    return {
      source: row.source,
      orderType: row.orderType,
      subtotal: Number(row.subtotal),
      discount: Number(row.discount),
      deliveryFee: Number(row.deliveryFee),
      paymentKind: row.paymentKind ?? null,
      settlementChannel: row.settlementChannel ?? null,
    };
  }

  async paymentMethodFacts(paymentMethodId: string | null): Promise<{ paymentKind: string | null; settlementChannel: string | null }> {
    if (!paymentMethodId) return { paymentKind: null, settlementChannel: null };
    const [row] = await this.db
      .select({ kind: paymentMethods.kind, channel: paymentMethods.settlement_channel })
      .from(paymentMethods)
      .where(eq(paymentMethods.id, paymentMethodId));
    return { paymentKind: row?.kind ?? null, settlementChannel: row?.channel ?? null };
  }

  /** الدور المتخصص لو متربط بحساب، وإلا الحساب الاحتياطي. */
  async accountFor(role: PostingRole, fallback: Account, branchId: string): Promise<Account> {
    if (role === POSTING_ROLE.CASH || role === POSTING_ROLE.SALES_REVENUE) return fallback;
    return (await this.posting.resolveAccount(role, { branchId })) ?? fallback;
  }

  async optionalAccount(role: PostingRole, branchId: string): Promise<Account | null> {
    return this.posting.resolveAccount(role, { branchId });
  }

  receivingRole(facts: Pick<SaleChannelFacts, "source" | "paymentKind" | "settlementChannel">): PostingRole {
    return saleReceivingRole(facts);
  }

  revenueRole(facts: Pick<SaleChannelFacts, "source" | "orderType">): PostingRole {
    return saleRevenueRole(facts);
  }

  /** هل الحساب ده اتقيّد عليه تحصيل للطلب ده (قيد البيع أو قيود تعديل الدفع)؟ */
  async orderHasDebitOn(orderId: string, accountId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(journalEntryLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journal_entry_id))
      .where(
        and(
          eq(journalEntryLines.account_id, accountId),
          sql`${journalEntryLines.debit} > 0`,
          inArray(journalEntries.status, ["POSTED"]),
          or(
            and(eq(journalEntries.source_type, "order_sale"), eq(journalEntries.source_id, orderId)),
            and(eq(journalEntryLines.reference_type, "order"), eq(journalEntryLines.reference_id, orderId))
          )
        )
      );
    return (row?.n ?? 0) > 0;
  }
}
