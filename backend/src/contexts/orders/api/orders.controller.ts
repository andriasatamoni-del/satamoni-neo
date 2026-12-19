import { Body, Controller, ForbiddenException, Get, Param, Patch, Post, Query, Req, UseFilters, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { RegisterOrderHandler } from "../application/commands/register-order.handler";
import { CancelOrderHandler } from "../application/commands/cancel-order.handler";
import { UpdateOrderStatusHandler } from "../application/commands/update-order-status.handler";
import { AdvanceKitchenStatusHandler } from "../application/commands/advance-kitchen-status.handler";
import { ListOrdersHandler } from "../application/queries/list-orders.handler";
import { ListKdsBoardHandler } from "../application/queries/list-kds-board.handler";
import { GetOrderTrackingHandler } from "../application/queries/get-order-tracking.handler";
import { OrderTrackingQueryDto } from "./dto/order-tracking-query.dto";
import { RegisterOrderDto } from "./dto/register-order.dto";
import { CancelOrderDto } from "./dto/cancel-order.dto";
import { UpdateOrderStatusDto } from "./dto/update-order-status.dto";
import { AdvanceKitchenStatusDto } from "./dto/advance-kitchen-status.dto";
import { JwtAuthGuard } from "../../identity-access/api/guards/jwt-auth.guard";
import { PermissionsGuard } from "../../identity-access/api/guards/permissions.guard";
import { RequirePermission } from "../../identity-access/api/guards/require-permission.decorator";
import type { AuthenticatedUser } from "../../identity-access/api/types";
import {
  BranchScopeGuard,
  BranchScoped,
  BranchResource,
  CurrentBranchScope,
  scopedBranchId,
  type BranchScope,
} from "../../../shared/authorization/branch-scope";
import { listResponse, MAX_PAGE_LIMIT, splitListQuery } from "../../../shared/http/list-query.dto";
import { ListOrdersQueryDto } from "./dto/list-orders-query.dto";
import { OrdersDomainErrorFilter } from "./filters/domain-error.filter";
import type { Order } from "../domain/order.aggregate";
import { PERMISSION } from "../../identity-access/domain/permission";

const TRACKING_PAGE_LIMIT = 50;

@Controller("orders")
@UseGuards(JwtAuthGuard, PermissionsGuard, BranchScopeGuard)
@BranchScoped()
@UseFilters(OrdersDomainErrorFilter)
export class OrdersController {
  constructor(
    private readonly registerOrder: RegisterOrderHandler,
    private readonly cancelOrder: CancelOrderHandler,
    private readonly updateOrderStatus: UpdateOrderStatusHandler,
    private readonly advanceKitchenStatus: AdvanceKitchenStatusHandler,
    private readonly listOrders: ListOrdersHandler,
    private readonly listKdsBoard: ListKdsBoardHandler,
    private readonly getOrderTracking: GetOrderTrackingHandler
  ) {}

  @Get()
  @RequirePermission(PERMISSION.ORDERS_VIEW, PERMISSION.ORDERS_CREATE)
  async list(@Query() query: ListOrdersQueryDto, @CurrentBranchScope() scope: BranchScope) {
    const { page, filter } = splitListQuery(query);
    const { orders, total } = await this.listOrders.execute({ ...filter, branchId: scopedBranchId(scope, filter.branchId) }, page);
    return listResponse(orders.map(toPublicOrder), total, page);
  }

  @Get("tracking")
  @RequirePermission(PERMISSION.ORDERS_VIEW, PERMISSION.ORDERS_CREATE)
  async tracking(@Query() query: OrderTrackingQueryDto, @CurrentBranchScope() scope: BranchScope) {
    const { paginate: _paginate, limit, offset, sort: _sort, order: _order, ...filter } = query;
    const page = { limit: Math.min(Math.max(limit ?? TRACKING_PAGE_LIMIT, 1), MAX_PAGE_LIMIT), offset: Math.max(offset ?? 0, 0) };
    const { orders, ...rest } = await this.getOrderTracking.execute({ ...filter, branchId: scopedBranchId(scope, filter.branchId) }, page);
    return { ...rest, items: orders, limit: page.limit, offset: page.offset };
  }

  @Get("kitchen-board")
  @RequirePermission(PERMISSION.KITCHEN_VIEW)
  async kitchenBoard(@Query("branchId") branchId: string | undefined, @Req() req: Request & { user: AuthenticatedUser }) {
    const effectiveBranchId = branchId || req.user.branchId;
    if (!effectiveBranchId) return [];
    return (await this.listKdsBoard.execute(effectiveBranchId)).map(toPublicOrder);
  }

  @Post()
  @RequirePermission(PERMISSION.ORDERS_CREATE)
  async create(@Body() dto: RegisterOrderDto, @Req() req: Request & { user: AuthenticatedUser }) {
    assertMayPlace(dto, req.user);
    const expectedDeliveryAt = dto.expectedDeliveryAt ? new Date(dto.expectedDeliveryAt) : null;
    return toPublicOrder(await this.registerOrder.execute({ ...dto, expectedDeliveryAt, createdBy: req.user.id }));
  }

  @Patch(":id/status")
  @BranchResource("orders")
  // التسليم/الإقفال: الكاشير معاه orders.complete. الإلغاء له endpoint لوحده على orders.manage أو orders.cancel (المحاسب).
  @RequirePermission(PERMISSION.ORDERS_MANAGE, PERMISSION.ORDERS_COMPLETE)
  async updateStatus(@Param("id") id: string, @Body() dto: UpdateOrderStatusDto) {
    return toPublicOrder(await this.updateOrderStatus.execute({ orderId: id, ...dto }));
  }

  @Patch(":id/kitchen-status")
  @BranchResource("orders")
  @RequirePermission(PERMISSION.KITCHEN_ADVANCE)
  async updateKitchenStatus(@Param("id") id: string, @Body() dto: AdvanceKitchenStatusDto) {
    return toPublicOrder(await this.advanceKitchenStatus.execute({ orderId: id, kitchenStatus: dto.kitchenStatus }));
  }

  @Patch(":id/cancel")
  @BranchResource("orders")
  @RequirePermission(PERMISSION.ORDERS_MANAGE, PERMISSION.ORDERS_CANCEL)
  async cancel(@Param("id") id: string, @Body() dto: CancelOrderDto, @Req() req: Request & { user: AuthenticatedUser }) {
    return toPublicOrder(await this.cancelOrder.execute({ orderId: id, reason: dto.reason, cancelledBy: req.user.id }));
  }
}

function assertMayPlace(dto: RegisterOrderDto, user: AuthenticatedUser): void {
  // التعديل صلاحية لوحدها: الكاشير يعدّل من غير ما يقدر يلغي أوردر بالكامل
  if (dto.replacesOrderId && !user.permissions.has(PERMISSION.ORDERS_MANAGE) && !user.permissions.has(PERMISSION.ORDERS_EDIT)) {
    throw new ForbiddenException("مش مسموحلك تعدّل طلبات");
  }
  if (dto.source === "callcenter" && !user.permissions.has(PERMISSION.ORDERS_CALLCENTER_CREATE)) {
    throw new ForbiddenException("مش مسموحلك تسجّل طلبات الكول سنتر");
  }
  if (dto.deliveryFee !== undefined && !user.permissions.has(PERMISSION.ORDERS_DELIVERY_FEE_OVERRIDE)) {
    throw new ForbiddenException("مش مسموحلك تعدّل رسوم التوصيل");
  }
}

function toPublicOrder(order: Order) {
  return {
    id: order.id,
    branchId: order.branchId,
    orderType: order.orderType,
    tableNumber: order.tableNumber,
    customerId: order.customerId,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    items: order.topLevelItems.map((i) => ({
      id: i.id,
      menuItemId: i.menuItemId,
      variantId: i.variantId,
      comboId: i.comboId,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      lineTotal: i.lineTotal,
      withoutIngredients: i.withoutIngredients,
      addons: order.addonsOf(i.id).map((a) => ({
        id: a.id,
        menuItemId: a.menuItemId,
        variantId: a.variantId,
        quantity: a.quantity,
        unitPrice: a.unitPrice,
        lineTotal: a.lineTotal,
      })),
    })),
    subtotal: order.subtotal,
    discount: order.discount,
    total: order.total,
    status: order.status,
    kitchenStatus: order.kitchenStatus,
    kitchenAcceptedAt: order.kitchenAcceptedAt,
    kitchenReadyAt: order.kitchenReadyAt,
    createdAt: order.createdAt,
    createdBy: order.createdBy,
    paymentMethodId: order.paymentMethodId,
    source: order.source,
    customerNotes: order.customerNotes,
    cancellationReason: order.cancellationReason,
    cancelledAt: order.cancelledAt,
    addressDetails: order.addressDetails,
    deliveryFee: order.deliveryFee,
    deliveryAreaId: order.deliveryAreaId,
    expectedDeliveryAt: order.expectedDeliveryAt,
    orderNumber: order.orderNumber,
    editedFromOrderId: order.editedFromOrderId,
  };
}
