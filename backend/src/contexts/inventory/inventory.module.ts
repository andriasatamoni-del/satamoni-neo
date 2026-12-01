import { Module } from "@nestjs/common";
import { IdentityAccessModule } from "../identity-access/identity-access.module";
import { INVENTORY_ITEM_REPOSITORY } from "./domain/ports/inventory-item-repository.port";
import { STOCK_MOVEMENT_REPOSITORY } from "./domain/ports/stock-movement-repository.port";
import { STOCKTAKE_REPOSITORY } from "./domain/ports/stocktake-repository.port";
import { BRANCH_STOCK_THRESHOLD_REPOSITORY } from "./domain/ports/branch-stock-threshold-repository.port";
import { TRANSFER_REQUEST_REPOSITORY } from "./domain/ports/transfer-request-repository.port";
import { INVENTORY_BATCH_REPOSITORY } from "./domain/ports/inventory-batch-repository.port";
import { InventoryItemRepository } from "./infrastructure/persistence/inventory-item.repository";
import { StockMovementRepository } from "./infrastructure/persistence/stock-movement.repository";
import { StocktakeRepository } from "./infrastructure/persistence/stocktake.repository";
import { BranchStockThresholdRepository } from "./infrastructure/persistence/branch-stock-threshold.repository";
import { TransferRequestRepository } from "./infrastructure/persistence/transfer-request.repository";
import { InventoryBatchRepository } from "./infrastructure/persistence/inventory-batch.repository";
import { RegisterInventoryItemHandler } from "./application/commands/register-inventory-item.handler";
import { UpdateInventoryItemHandler } from "./application/commands/update-inventory-item.handler";
import { InventoryItemsTabular } from "./application/tabular/inventory-items.tabular";
import { ExportInventoryItemsQueryDto } from "./api/dto/export-inventory-items-query.dto";
import { TabularController } from "../../shared/tabular/tabular.controller";
import { PERMISSION } from "../identity-access/domain/permission";
import { RecordStockMovementHandler } from "./application/commands/record-stock-movement.handler";
import { RegisterStocktakeHandler } from "./application/commands/register-stocktake.handler";
import { UpdateStockThresholdHandler } from "./application/commands/update-stock-threshold.handler";
import { RegisterTransferRequestHandler } from "./application/commands/register-transfer-request.handler";
import { ApproveTransferRequestHandler } from "./application/commands/approve-transfer-request.handler";
import { RejectTransferRequestHandler } from "./application/commands/reject-transfer-request.handler";
import { DispatchTransferRequestHandler } from "./application/commands/dispatch-transfer-request.handler";
import { ReceiveTransferRequestHandler } from "./application/commands/receive-transfer-request.handler";
import { CancelTransferRequestHandler } from "./application/commands/cancel-transfer-request.handler";
import { WriteOffInventoryBatchHandler } from "./application/commands/write-off-inventory-batch.handler";
import { ListInventoryItemsHandler } from "./application/queries/list-inventory-items.handler";
import { GetBranchBalanceHandler } from "./application/queries/get-branch-balance.handler";
import { ListStocktakesHandler } from "./application/queries/list-stocktakes.handler";
import { GetStocktakeHandler } from "./application/queries/get-stocktake.handler";
import { GetStocktakeBoardHandler } from "./application/queries/get-stocktake-board.handler";
import { GetStockThresholdHandler } from "./application/queries/get-stock-threshold.handler";
import { ListLowStockHandler } from "./application/queries/list-low-stock.handler";
import { ListTransferRequestsHandler } from "./application/queries/list-transfer-requests.handler";
import { ListInventoryBatchesHandler } from "./application/queries/list-inventory-batches.handler";
import { GetRequisitionSuggestionHandler } from "./application/queries/get-requisition-suggestion.handler";
import { REQUISITION_SUGGESTION_READER } from "./domain/ports/requisition-suggestion-reader.port";
import { INVENTORY_ITEM_USAGE_READER } from "./domain/ports/inventory-item-usage-reader.port";
import { BRANCH_STOCK_READER } from "./domain/ports/branch-stock-reader.port";
import { InventoryItemUsageReader } from "./infrastructure/persistence/inventory-item-usage.reader";
import { BranchStockReader } from "./infrastructure/persistence/branch-stock.reader";
import { ArchiveInventoryItemHandler } from "./application/commands/archive-inventory-item.handler";
import { RegisterBranchTransferHandler } from "./application/commands/register-branch-transfer.handler";
import { ListBranchStockHandler } from "./application/queries/list-branch-stock.handler";
import { RequisitionSuggestionReader } from "./infrastructure/persistence/requisition-suggestion.reader";
import { InventoryController } from "./api/inventory.controller";
import { OpeningBalanceController } from "./api/opening-balance.controller";
import { OPENING_BALANCE_REPOSITORY } from "./domain/ports/opening-balance-repository.port";
import { OpeningBalanceRepository } from "./infrastructure/persistence/opening-balance.repository";
import { SaveOpeningBalanceDraftHandler } from "./application/commands/save-opening-balance-draft.handler";
import { DeleteOpeningBalanceDraftHandler } from "./application/commands/delete-opening-balance-draft.handler";
import { PostOpeningBalanceHandler } from "./application/commands/post-opening-balance.handler";
import { ReverseOpeningBalanceHandler } from "./application/commands/reverse-opening-balance.handler";
import { ListOpeningBalancesHandler } from "./application/queries/list-opening-balances.handler";
import { GetOpeningBalanceHandler } from "./application/queries/get-opening-balance.handler";
import { ListPostedOpeningBalanceItemsHandler } from "./application/queries/list-posted-opening-balance-items.handler";
import { OpeningBalanceImportService } from "./application/tabular/opening-balance-import.service";

@Module({
  imports: [IdentityAccessModule],
  controllers: [
    OpeningBalanceController,
    InventoryController,
    TabularController({
      path: "inventory/items",
      adapter: InventoryItemsTabular,
      exportQuery: ExportInventoryItemsQueryDto,
      permissions: {
        export: [PERMISSION.INVENTORY_ITEMS_VIEW, PERMISSION.INVENTORY_ITEMS_MANAGE],
        import: [PERMISSION.INVENTORY_ITEMS_MANAGE],
      },
    }),
  ],
  providers: [
    { provide: INVENTORY_ITEM_REPOSITORY, useClass: InventoryItemRepository },
    { provide: STOCK_MOVEMENT_REPOSITORY, useClass: StockMovementRepository },
    { provide: STOCKTAKE_REPOSITORY, useClass: StocktakeRepository },
    { provide: BRANCH_STOCK_THRESHOLD_REPOSITORY, useClass: BranchStockThresholdRepository },
    { provide: TRANSFER_REQUEST_REPOSITORY, useClass: TransferRequestRepository },
    { provide: INVENTORY_BATCH_REPOSITORY, useClass: InventoryBatchRepository },
    { provide: REQUISITION_SUGGESTION_READER, useClass: RequisitionSuggestionReader },
    { provide: INVENTORY_ITEM_USAGE_READER, useClass: InventoryItemUsageReader },
    { provide: BRANCH_STOCK_READER, useClass: BranchStockReader },
    { provide: OPENING_BALANCE_REPOSITORY, useClass: OpeningBalanceRepository },
    SaveOpeningBalanceDraftHandler,
    DeleteOpeningBalanceDraftHandler,
    PostOpeningBalanceHandler,
    ReverseOpeningBalanceHandler,
    ListOpeningBalancesHandler,
    GetOpeningBalanceHandler,
    ListPostedOpeningBalanceItemsHandler,
    OpeningBalanceImportService,
    ArchiveInventoryItemHandler,
    RegisterBranchTransferHandler,
    ListBranchStockHandler,
    GetRequisitionSuggestionHandler,
    RegisterInventoryItemHandler,
    UpdateInventoryItemHandler,
    InventoryItemsTabular,
    RecordStockMovementHandler,
    RegisterStocktakeHandler,
    UpdateStockThresholdHandler,
    RegisterTransferRequestHandler,
    ApproveTransferRequestHandler,
    RejectTransferRequestHandler,
    DispatchTransferRequestHandler,
    ReceiveTransferRequestHandler,
    CancelTransferRequestHandler,
    WriteOffInventoryBatchHandler,
    ListInventoryItemsHandler,
    GetBranchBalanceHandler,
    ListStocktakesHandler,
    GetStocktakeHandler,
    GetStocktakeBoardHandler,
    GetStockThresholdHandler,
    ListLowStockHandler,
    ListTransferRequestsHandler,
    ListInventoryBatchesHandler,
  ],
  exports: [INVENTORY_ITEM_REPOSITORY, STOCK_MOVEMENT_REPOSITORY, TRANSFER_REQUEST_REPOSITORY, INVENTORY_BATCH_REPOSITORY],
})
export class InventoryModule {}
