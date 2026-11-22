import { Inject, Injectable } from "@nestjs/common";
import { and, asc, count, eq, gte, inArray, lte, sum } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import type { PageRequest } from "../../../../shared/http/list-query.dto";
import { paginate, totalOf } from "../../../../shared/database/pagination";
import { orders } from "../../../orders/infrastructure/persistence/orders.tables";
import { paymentMethods, payments } from "../../../payment-control/infrastructure/persistence/payment-control.tables";
import { users } from "../../../identity-access/infrastructure/persistence/identity-access.tables";
import type { ShiftOrderLine, ShiftPaymentGroup, ShiftWindow } from "../../domain/shift-payment-summary";
import type { ShiftReconciliationReaderPort } from "../../domain/ports/shift-reconciliation-reader.port";

const CANCELLED_STATUS = "cancelled";

@Injectable()
export class ShiftReconciliationReader implements ShiftReconciliationReaderPort {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async ordersPage(window: ShiftWindow, page: PageRequest): Promise<{ orders: ShiftOrderLine[]; total: number }> {
    const where = this.windowCondition(window);
    const query = this.db
      .select({
        orderId: orders.id,
        createdAt: orders.created_at,
        orderType: orders.order_type,
        status: orders.status,
        customerName: orders.customer_name,
        total: orders.total,
        paidAmount: payments.amount,
        paymentMethodId: payments.payment_method_id,
        paymentMethodName: paymentMethods.name,
        methodKind: payments.method_kind,
      })
      .from(orders)
      .leftJoin(payments, eq(payments.order_id, orders.id))
      .leftJoin(paymentMethods, eq(paymentMethods.id, payments.payment_method_id))
      .where(where)
      .orderBy(asc(orders.created_at), asc(orders.id))
      .$dynamic();

    const { rows, total } = await paginate(query, page, async () => totalOf(await this.db.select({ total: count() }).from(orders).where(where)));
    return {
      orders: rows.map((row) => ({ ...row, total: Number(row.total), paidAmount: row.paidAmount === null ? null : Number(row.paidAmount) })),
      total,
    };
  }

  async paymentGroups(window: ShiftWindow): Promise<ShiftPaymentGroup[]> {
    const rows = await this.db
      .select({
        status: orders.status,
        paymentMethodId: payments.payment_method_id,
        name: paymentMethods.name,
        kind: payments.method_kind,
        orderCount: count(),
        total: sum(orders.total),
      })
      .from(orders)
      .leftJoin(payments, eq(payments.order_id, orders.id))
      .leftJoin(paymentMethods, eq(paymentMethods.id, payments.payment_method_id))
      .where(this.windowCondition(window))
      .groupBy(orders.status, payments.payment_method_id, paymentMethods.name, payments.method_kind);

    return rows.map(({ status, ...row }) => ({
      ...row,
      cancelled: status === CANCELLED_STATUS,
      orderCount: Number(row.orderCount),
      total: Number(row.total ?? 0),
    }));
  }

  async userNames(userIds: string[]): Promise<Map<string, string>> {
    const ids = [...new Set(userIds)];
    if (ids.length === 0) return new Map();
    const rows = await this.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids));
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  private windowCondition(window: ShiftWindow) {
    return and(
      eq(orders.branch_id, window.branchId),
      eq(orders.created_by, window.userId),
      gte(orders.created_at, window.fromTs),
      lte(orders.created_at, window.toTs)
    );
  }
}
