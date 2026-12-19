import { INVENTORY_ITEM_REPOSITORY, type InventoryItemRepositoryPort } from "../../inventory/domain/ports/inventory-item-repository.port";
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query, Req, UseFilters, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { OpenShiftHandler } from "../application/commands/open-shift.handler";
import { CloseShiftHandler } from "../application/commands/close-shift.handler";
import { ReviewShiftVarianceHandler } from "../application/commands/review-shift-variance.handler";
import { PreviewShiftHandler } from "../application/queries/preview-shift.handler";
import { ListShiftsHandler } from "../application/queries/list-shifts.handler";
import { RegisterCashDrawerEntryHandler } from "../application/commands/register-cash-drawer-entry.handler";
import { ListCashDrawerEntriesHandler } from "../application/queries/list-cash-drawer-entries.handler";
import { ApproveCashDrawerEntryHandler, DeleteCashDrawerEntryHandler, UpdateCashDrawerEntryHandler } from "../application/commands/manage-cash-drawer-entry.handlers";
import { OpenShiftDto } from "./dto/open-shift.dto";
import { CloseShiftDto } from "./dto/close-shift.dto";
import { ReviewShiftVarianceDto } from "./dto/review-shift-variance.dto";
import { RegisterCashDrawerEntryDto } from "./dto/register-cash-drawer-entry.dto";
import type { CashDrawerEntry } from "../domain/cash-drawer-entry.aggregate";
import { JwtAuthGuard } from "../../identity-access/api/guards/jwt-auth.guard";
import { PermissionsGuard } from "../../identity-access/api/guards/permissions.guard";
import { RequirePermission } from "../../identity-access/api/guards/require-permission.decorator";
import type { AuthenticatedUser } from "../../identity-access/api/types";
import { BranchScopeGuard, BranchScoped, BranchResource, branchScopeOf } from "../../../shared/authorization/branch-scope";
import { ShiftsDomainErrorFilter } from "./filters/domain-error.filter";
import type { CashierShift } from "../domain/cashier-shift.aggregate";
import { PERMISSION } from "../../identity-access/domain/permission";
import { ListQueryDto, cappedPage, listResponse, splitListQuery } from "../../../shared/http/list-query.dto";
import { ListShiftsQueryDto } from "./dto/list-shifts-query.dto";
import { ReconcileShiftDto } from "./dto/reconcile-shift.dto";
import { ReconcileShiftHandler } from "../application/commands/reconcile-shift.handler";
import { GetShiftReconciliationHandler, type ShiftReconciliationView } from "../application/queries/get-shift-reconciliation.handler";
import { ListShiftOrdersHandler } from "../application/queries/list-shift-orders.handler";

type Req_ = Request & { user: AuthenticatedUser };

@Controller("shifts")
@UseGuards(JwtAuthGuard, PermissionsGuard, BranchScopeGuard)
@UseFilters(ShiftsDomainErrorFilter)
export class ShiftsController {
  constructor(
    private readonly openShift: OpenShiftHandler,
    private readonly closeShift: CloseShiftHandler,
    private readonly reviewShiftVariance: ReviewShiftVarianceHandler,
    private readonly previewShift: PreviewShiftHandler,
    private readonly listShifts: ListShiftsHandler,
    private readonly registerCashDrawerEntry: RegisterCashDrawerEntryHandler,
    private readonly listCashDrawerEntries: ListCashDrawerEntriesHandler,
    private readonly updateCashDrawerEntry: UpdateCashDrawerEntryHandler,
    private readonly deleteCashDrawerEntry: DeleteCashDrawerEntryHandler,
    private readonly approveCashDrawerEntry: ApproveCashDrawerEntryHandler,
    private readonly getShiftReconciliation: GetShiftReconciliationHandler,
    private readonly reconcileShift: ReconcileShiftHandler,
    private readonly listShiftOrders: ListShiftOrdersHandler,
    @Inject(INVENTORY_ITEM_REPOSITORY) private readonly inventoryItems: InventoryItemRepositoryPort
  ) {}

  @BranchScoped()
  @Post("open")
  @RequirePermission(PERMISSION.SHIFTS_OPEN_OWN)
  async open(@Body() dto: OpenShiftDto, @Req() req: Req_) {
    const branchId = branchScopeOf(req.user).kind === "all" ? dto.branchId || req.user.branchId : req.user.branchId;
    return toPublicShift(
      await this.openShift.execute({ branchId, userId: req.user.id, openingCash: dto.openingCash, openingNotes: dto.openingNotes })
    );
  }

  @Get("current")
  @RequirePermission(PERMISSION.SHIFTS_VIEW_OWN)
  async current(@Req() req: Req_) {
    const shift = await this.listShifts.currentForUser(req.user.id);
    return shift ? toPublicShift(shift) : null;
  }

  @BranchScoped()
  @BranchResource("cashier_shifts")
  @Get(":id/preview")
  @RequirePermission(PERMISSION.SHIFTS_VIEW_OWN)
  async preview(@Param("id") id: string) {
    return this.previewShift.execute(id);
  }

  @BranchScoped()
  @BranchResource("cashier_shifts")
  @Post(":id/close")
  @RequirePermission(PERMISSION.SHIFTS_CLOSE_OWN)
  async close(@Param("id") id: string, @Body() dto: CloseShiftDto, @Req() req: Req_) {
    return toPublicShift(
      await this.closeShift.execute({ shiftId: id, actualCash: dto.actualCash, closingNotes: dto.closingNotes, closedBy: req.user.id })
    );
  }

  @BranchScoped()
  @BranchResource("cashier_shifts")
  @Post(":id/review")
  @RequirePermission(PERMISSION.SHIFTS_REVIEW)
  async review(@Param("id") id: string, @Body() dto: ReviewShiftVarianceDto, @Req() req: Req_) {
    return toPublicShift(
      await this.reviewShiftVariance.execute({ shiftId: id, decision: dto.decision, notes: dto.notes, reviewerId: req.user.id })
    );
  }

  @BranchScoped()
  @Get()
  @RequirePermission(PERMISSION.SHIFTS_VIEW_BRANCH, PERMISSION.SHIFTS_RECONCILE)
  async list(@Query() query: ListShiftsQueryDto, @Req() req: Req_) {
    const { page, filter } = splitListQuery(query);
    const effectiveBranchId = filter.branchId || req.user.branchId;
    if (!effectiveBranchId) return listResponse([], 0, page);
    const { shifts, total, userNames } = await this.listShifts.execute({ ...filter, branchId: effectiveBranchId }, cappedPage(query, page, 200, 200));
    return listResponse(
      shifts.map((shift) => ({ ...toPublicShift(shift), cashierName: userNames.get(shift.userId) ?? null })),
      total,
      page
    );
  }

  @BranchScoped()
  @BranchResource("cashier_shifts")
  @Get(":id/reconciliation")
  @RequirePermission(PERMISSION.SHIFTS_RECONCILE, PERMISSION.SHIFTS_VIEW_BRANCH)
  async reconciliation(@Param("id") id: string) {
    return toPublicReconciliation(await this.getShiftReconciliation.execute(id));
  }

  @BranchScoped()
  @BranchResource("cashier_shifts")
  @Get(":id/orders")
  @RequirePermission(PERMISSION.SHIFTS_RECONCILE, PERMISSION.SHIFTS_VIEW_BRANCH)
  async orders(@Param("id") id: string, @Query() query: ListQueryDto) {
    const { page } = splitListQuery(query);
    const { orders, total } = await this.listShiftOrders.execute(id, cappedPage(query, page, 500, 500));
    return listResponse(orders, total, page);
  }

  @BranchScoped()
  @BranchResource("cashier_shifts")
  @Post(":id/reconcile")
  @RequirePermission(PERMISSION.SHIFTS_RECONCILE)
  async reconcile(@Param("id") id: string, @Body() dto: ReconcileShiftDto, @Req() req: Req_) {
    return toPublicShift(
      await this.reconcileShift.execute({
        shiftId: id,
        shortageAmount: dto.shortageAmount,
        shortageResolution: dto.shortageResolution ?? null,
        purchaseDescription: dto.purchaseDescription ?? null,
        notes: dto.notes,
        reconciledBy: req.user.id,
      })
    );
  }

  // أصناف المواد الخام اللي الكاشير يقدر يختار منها في فاتورة المشترى (من غير صلاحية شاشة المخزون)
  @Get("purchasable-items")
  @RequirePermission(PERMISSION.SHIFTS_RECORD_CASH_ENTRY)
  async purchasableItems() {
    const items = await this.inventoryItems.list();
    return items
      .filter((item) => item.itemType === "raw" && !item.archivedAt)
      .map((item) => ({ id: item.id, name: item.name, unit: item.unit, unitCost: item.unitCost }));
  }

  @BranchScoped()
  @BranchResource("cashier_shifts")
  @Post(":id/cash-drawer-entries")
  @RequirePermission(PERMISSION.SHIFTS_RECORD_CASH_ENTRY)
  async addCashDrawerEntry(@Param("id") id: string, @Body() dto: RegisterCashDrawerEntryDto, @Req() req: Req_) {
    return toPublicCashDrawerEntry(
      await this.registerCashDrawerEntry.execute({
        shiftId: id,
        entryType: dto.entryType,
        amount: dto.amount,
        label: dto.label,
        notes: dto.notes,
        vendorName: dto.vendorName,
        invoiceNumber: dto.invoiceNumber,
        items: dto.items,
        createdBy: req.user.id,
      })
    );
  }

  // الكاشير يعدّل/يمسح المسودة طول ما الشيفت شغال
  @BranchScoped()
  @BranchResource("cashier_shifts")
  @Patch(":id/cash-drawer-entries/:entryId")
  @RequirePermission(PERMISSION.SHIFTS_RECORD_CASH_ENTRY)
  async editCashDrawerEntry(@Param("id") id: string, @Param("entryId") entryId: string, @Body() dto: RegisterCashDrawerEntryDto) {
    return toPublicCashDrawerEntry(
      await this.updateCashDrawerEntry.execute({
        shiftId: id,
        entryId,
        entryType: dto.entryType,
        amount: dto.amount,
        label: dto.label,
        notes: dto.notes,
        vendorName: dto.vendorName,
        invoiceNumber: dto.invoiceNumber,
        items: dto.items,
      })
    );
  }

  @BranchScoped()
  @BranchResource("cashier_shifts")
  @Delete(":id/cash-drawer-entries/:entryId")
  @HttpCode(204)
  @RequirePermission(PERMISSION.SHIFTS_RECORD_CASH_ENTRY)
  async removeCashDrawerEntry(@Param("id") id: string, @Param("entryId") entryId: string) {
    await this.deleteCashDrawerEntry.execute({ shiftId: id, entryId });
  }

  // اعتماد المحاسب: القيد المحاسبي ودخول المخزن بيحصلوا هنا
  @BranchScoped()
  @BranchResource("cashier_shifts")
  @Post(":id/cash-drawer-entries/:entryId/approve")
  @RequirePermission(PERMISSION.SHIFTS_APPROVE_CASH_ENTRY)
  async approveDrawerEntry(@Param("id") id: string, @Param("entryId") entryId: string, @Req() req: Req_) {
    return toPublicCashDrawerEntry(await this.approveCashDrawerEntry.execute({ shiftId: id, entryId, approvedBy: req.user.id }));
  }

  @BranchScoped()
  @BranchResource("cashier_shifts")
  @Get(":id/cash-drawer-entries")
  @RequirePermission(PERMISSION.SHIFTS_VIEW_OWN)
  async cashDrawerEntries(@Param("id") id: string) {
    return (await this.listCashDrawerEntries.execute(id)).map(toPublicCashDrawerEntry);
  }
}

function toPublicShift(shift: CashierShift) {
  return {
    id: shift.id,
    branchId: shift.branchId,
    userId: shift.userId,
    status: shift.status,
    openedAt: shift.openedAt,
    openingCash: shift.openingCash,
    openingNotes: shift.openingNotes,
    closedAt: shift.closedAt,
    actualCash: shift.actualCash,
    expectedCash: shift.expectedCash,
    cashVariance: shift.cashVariance,
    closingNotes: shift.closingNotes,
    cashSales: shift.cashSales,
    cardSales: shift.cardSales,
    otherSales: shift.otherSales,
    orderCount: shift.orderCount,
    cashExpensesTotal: shift.cashExpensesTotal,
    cashPurchasesTotal: shift.cashPurchasesTotal,
    varianceStatus: shift.varianceStatus,
    varianceReviewedAt: shift.varianceReviewedAt,
    varianceReviewNotes: shift.varianceReviewNotes,
    reconciliationStatus: shift.reconciliationStatus,
    reconciledAt: shift.reconciledAt,
    reconciliationNotes: shift.reconciliationNotes,
    shortageAmount: shift.shortageAmount,
    shortageAdjustmentId: shift.shortageAdjustmentId,
    shortageResolution: shift.shortageResolution,
    shortagePurchaseId: shift.shortagePurchaseId,
  };
}

function toPublicReconciliation(view: ShiftReconciliationView) {
  return {
    shift: { ...toPublicShift(view.shift), cashierName: view.cashierName, reconciledByName: view.reconciledByName },
    employee: view.employee,
    methodTotals: view.summary.methodTotals,
    countedOrderCount: view.summary.countedOrderCount,
    cancelledOrderCount: view.summary.cancelledOrderCount,
    grandTotal: view.summary.grandTotal,
    drawerEntries: view.drawerEntries.map(toPublicCashDrawerEntry),
    suggestedShortage: view.suggestedShortage,
  };
}

function toPublicCashDrawerEntry(entry: CashDrawerEntry) {
  return {
    id: entry.id,
    shiftId: entry.shiftId,
    entryType: entry.entryType,
    amount: entry.amount,
    label: entry.label,
    notes: entry.notes,
    vendorName: entry.vendorName,
    invoiceNumber: entry.invoiceNumber,
    lines: entry.lines,
    createdAt: entry.createdAt,
    status: entry.status,
    approvedBy: entry.approvedBy,
    approvedAt: entry.approvedAt,
    updatedAt: entry.updatedAt,
  };
}
