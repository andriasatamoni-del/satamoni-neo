import type { Order } from "../order.aggregate";
import type { PageRequest } from "../../../../shared/http/list-query.dto";

export interface OrderListFilter {
  branchId?: string;
  status?: string;
  orderType?: string;
  source?: string;
  customerId?: string;
  q?: string;
  from?: string;
  to?: string;
  sort?: string;
  order?: "asc" | "desc";
}

export interface OrderRepositoryPort {
  save(order: Order): Promise<void>;
  findById(id: string): Promise<Order | null>;
  findByLegacyOrderId(legacyId: number): Promise<Order | null>;
  updatePaymentMethod(orderId: string, paymentMethodId: string): Promise<void>;
  findByClientRequestId(clientRequestId: string): Promise<Order | null>;
  list(filter?: { branchId?: string }): Promise<Order[]>;
  search(filter: OrderListFilter, page?: PageRequest): Promise<{ orders: Order[]; total: number }>;
}

export const ORDER_REPOSITORY = Symbol("ORDER_REPOSITORY");
