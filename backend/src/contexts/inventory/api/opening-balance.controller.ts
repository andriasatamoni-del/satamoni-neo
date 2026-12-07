import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req, StreamableFile, UploadedFile, UseFilters, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { JwtAuthGuard } from "../../identity-access/api/guards/jwt-auth.guard";
import { PermissionsGuard } from "../../identity-access/api/guards/permissions.guard";
import { RequirePermission } from "../../identity-access/api/guards/require-permission.decorator";
import type { AuthenticatedUser } from "../../identity-access/api/types";
import { PERMISSION } from "../../identity-access/domain/permission";
import { BranchResource, BranchScoped, BranchScopeGuard, CurrentBranchScope, scopedBranchId, type BranchScope } from "../../../shared/authorization/branch-scope";
import { listResponse, splitListQuery } from "../../../shared/http/list-query.dto";
import { TabularExportQueryDto, TabularUpload, tabularDownload } from "../../../shared/tabular/tabular-http";
import type { UploadedTabularFile } from "../../../shared/tabular/tabular.service";
import { SaveOpeningBalanceDraftHandler } from "../application/commands/save-opening-balance-draft.handler";
import { DeleteOpeningBalanceDraftHandler } from "../application/commands/delete-opening-balance-draft.handler";
import { PostOpeningBalanceHandler } from "../application/commands/post-opening-balance.handler";
import { ReverseOpeningBalanceHandler } from "../application/commands/reverse-opening-balance.handler";
import { ListOpeningBalancesHandler } from "../application/queries/list-opening-balances.handler";
import { GetOpeningBalanceHandler } from "../application/queries/get-opening-balance.handler";
import { ListPostedOpeningBalanceItemsHandler } from "../application/queries/list-posted-opening-balance-items.handler";
import { OpeningBalanceImportService } from "../application/tabular/opening-balance-import.service";
import type { OpeningBalance } from "../domain/opening-balance.aggregate";
import { InventoryDomainErrorFilter } from "./filters/domain-error.filter";
import {
  CreateOpeningBalanceDto,
  ListOpeningBalancesQueryDto,
  OpeningBalanceBranchQueryDto,
  ReverseOpeningBalanceDto,
  ReviseOpeningBalanceDto,
} from "./dto/opening-balance.dto";

type AuthenticatedRequest = Request & { user: AuthenticatedUser };

@Controller("inventory/opening-balances")
@UseGuards(JwtAuthGuard, PermissionsGuard, BranchScopeGuard)
@UseFilters(InventoryDomainErrorFilter)
export class OpeningBalanceController {
  constructor(
    private readonly saveDraft: SaveOpeningBalanceDraftHandler,
    private readonly deleteDraft: DeleteOpeningBalanceDraftHandler,
    private readonly postDocument: PostOpeningBalanceHandler,
    private readonly reverseDocument: ReverseOpeningBalanceHandler,
    private readonly listDocuments: ListOpeningBalancesHandler,
    private readonly getDocument: GetOpeningBalanceHandler,
    private readonly listPostedItems: ListPostedOpeningBalanceItemsHandler,
    private readonly importService: OpeningBalanceImportService
  ) {}

  @BranchScoped()
  @Get()
  @RequirePermission(PERMISSION.INVENTORY_OPENING_BALANCE, PERMISSION.INVENTORY_OPENING_BALANCE_REVERSE)
  async list(@Query() query: ListOpeningBalancesQueryDto, @CurrentBranchScope() scope: BranchScope) {
    const { page, filter } = splitListQuery(query);
    const { rows, total } = await this.listDocuments.execute({ branchId: scopedBranchId(scope, filter.branchId), status: filter.status }, page);
    return listResponse(rows, total, page);
  }

  @BranchScoped()
  @Get("posted-items")
  @RequirePermission(PERMISSION.INVENTORY_OPENING_BALANCE, PERMISSION.INVENTORY_OPENING_BALANCE_REVERSE)
  async postedItems(@Query() query: OpeningBalanceBranchQueryDto) {
    return this.listPostedItems.execute(query.branchId);
  }

  @Get("import-template")
  @RequirePermission(PERMISSION.INVENTORY_OPENING_BALANCE)
  async importTemplate(@Query() query: TabularExportQueryDto): Promise<StreamableFile> {
    return tabularDownload(await this.importService.template(query.format ?? "xlsx"));
  }

  @BranchScoped()
  @Post("import-preview")
  @HttpCode(200)
  @RequirePermission(PERMISSION.INVENTORY_OPENING_BALANCE)
  @TabularUpload()
  async importPreview(@Query() query: OpeningBalanceBranchQueryDto, @UploadedFile() file: UploadedTabularFile | undefined) {
    return this.importService.preview(query.branchId, file);
  }

  @BranchScoped()
  @BranchResource("opening_balances")
  @Get(":id")
  @RequirePermission(PERMISSION.INVENTORY_OPENING_BALANCE, PERMISSION.INVENTORY_OPENING_BALANCE_REVERSE)
  async get(@Param("id", ParseUUIDPipe) id: string) {
    return toPublicOpeningBalance(await this.getDocument.execute(id));
  }

  @BranchScoped()
  @Post()
  @RequirePermission(PERMISSION.INVENTORY_OPENING_BALANCE)
  async create(@Body() dto: CreateOpeningBalanceDto, @Req() req: AuthenticatedRequest) {
    const document = await this.saveDraft.create({
      branchId: dto.branchId,
      balanceDate: new Date(dto.balanceDate),
      notes: dto.notes,
      lines: dto.lines,
      createdBy: req.user.id,
    });
    return toPublicOpeningBalance(document);
  }

  @BranchScoped()
  @BranchResource("opening_balances")
  @Put(":id")
  @RequirePermission(PERMISSION.INVENTORY_OPENING_BALANCE)
  async revise(@Param("id", ParseUUIDPipe) id: string, @Body() dto: ReviseOpeningBalanceDto) {
    const document = await this.saveDraft.revise({
      openingBalanceId: id,
      balanceDate: new Date(dto.balanceDate),
      notes: dto.notes,
      lines: dto.lines,
    });
    return toPublicOpeningBalance(document);
  }

  @BranchScoped()
  @BranchResource("opening_balances")
  @Delete(":id")
  @HttpCode(204)
  @RequirePermission(PERMISSION.INVENTORY_OPENING_BALANCE)
  async remove(@Param("id", ParseUUIDPipe) id: string): Promise<void> {
    await this.deleteDraft.execute(id);
  }

  @BranchScoped()
  @BranchResource("opening_balances")
  @Post(":id/post")
  @HttpCode(200)
  @RequirePermission(PERMISSION.INVENTORY_OPENING_BALANCE)
  async post(@Param("id", ParseUUIDPipe) id: string, @Req() req: AuthenticatedRequest) {
    return toPublicOpeningBalance(await this.postDocument.execute({ openingBalanceId: id, postedBy: req.user.id }));
  }

  @BranchScoped()
  @BranchResource("opening_balances")
  @Post(":id/reverse")
  @HttpCode(200)
  @RequirePermission(PERMISSION.INVENTORY_OPENING_BALANCE_REVERSE)
  async reverse(@Param("id", ParseUUIDPipe) id: string, @Body() dto: ReverseOpeningBalanceDto, @Req() req: AuthenticatedRequest) {
    return toPublicOpeningBalance(await this.reverseDocument.execute({ openingBalanceId: id, reversedBy: req.user.id, reason: dto.reason }));
  }
}

function toPublicOpeningBalance(document: OpeningBalance) {
  return {
    id: document.id,
    branchId: document.branchId,
    balanceDate: document.balanceDate,
    status: document.status,
    notes: document.notes,
    totalValue: document.totalValue,
    createdBy: document.createdBy,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
    postedBy: document.postedBy,
    postedAt: document.postedAt,
    reversedBy: document.reversedBy,
    reversedAt: document.reversedAt,
    reversalReason: document.reversalReason,
    lines: document.lines.map((l) => ({
      id: l.id,
      inventoryItemId: l.inventoryItemId,
      quantity: l.quantity,
      unitCost: l.unitCost,
      totalValue: l.totalValue,
      movementId: l.movementId,
      reversalMovementId: l.reversalMovementId,
    })),
  };
}
