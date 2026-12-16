import { Module, OnModuleInit } from "@nestjs/common";
import { EventBusService } from "../../shared/events/event-bus.service";
import { IdentityAccessModule } from "../identity-access/identity-access.module";
import { ACCOUNT_REPOSITORY } from "./domain/ports/account-repository.port";
import { JOURNAL_ENTRY_REPOSITORY } from "./domain/ports/journal-entry-repository.port";
import { ACCOUNTING_REPORTS_READER } from "./domain/ports/accounting-reports-reader.port";
import { ACCOUNTING_PERIOD_REPOSITORY } from "./domain/ports/accounting-period-repository.port";
import { FISCAL_YEAR_CLOSING_REPOSITORY } from "./domain/ports/fiscal-year-closing-repository.port";
import { AccountRepository } from "./infrastructure/persistence/account.repository";
import { JournalEntryRepository } from "./infrastructure/persistence/journal-entry.repository";
import { AccountingReportsReader } from "./infrastructure/persistence/accounting-reports-reader";
import { AccountingPeriodRepository } from "./infrastructure/persistence/accounting-period.repository";
import { FiscalYearClosingRepository } from "./infrastructure/persistence/fiscal-year-closing.repository";
import { RegisterAccountHandler } from "./application/commands/register-account.handler";
import { UpdateAccountHandler } from "./application/commands/update-account.handler";
import { GetBalanceSheetHandler } from "./application/queries/get-balance-sheet.handler";
import { RegisterJournalEntryHandler } from "./application/commands/register-journal-entry.handler";
import { PostJournalEntryHandler } from "./application/commands/post-journal-entry.handler";
import { ReverseJournalEntryHandler } from "./application/commands/reverse-journal-entry.handler";
import { ClosePeriodHandler } from "./application/commands/close-period.handler";
import { CloseFiscalYearHandler } from "./application/commands/close-fiscal-year.handler";
import { FiscalYearService } from "./application/services/fiscal-year.service";
import { FixedAssetsService } from "./application/services/fixed-assets.service";
import { CashFlowService } from "./application/services/cash-flow.service";
import { SupplierAgingService } from "./application/services/supplier-aging.service";
import { BudgetService } from "./application/services/budget.service";
import { VatService } from "./application/services/vat.service";
import { RecurringEntriesService } from "./application/services/recurring-entries.service";
import { CustodyService } from "./application/services/custody.service";
import { BankReconciliationService } from "./application/services/bank-reconciliation.service";
import { AmortizationService } from "./application/services/amortization.service";
import { MonthEndController } from "./api/month-end.controller";
import { ReceivablesTaxController } from "./api/receivables-tax.controller";
import { CostCenterService } from "./application/services/cost-center.service";
import { WithholdingTaxService } from "./application/services/withholding-tax.service";
import { CreditCustomersService } from "./application/services/credit-customers.service";
import { BranchProfitabilityService } from "./application/services/branch-profitability.service";
import { WalletReconciliationService } from "./application/services/wallet-reconciliation.service";
import { BalanceTransferService } from "./application/services/balance-transfer.service";
import { SalePostingAccountsService } from "./application/services/sale-posting-accounts.service";
import { PostOrderSaleJournalEntryHandler } from "./application/commands/post-order-sale-journal-entry.handler";
import { PostOrderCancellationJournalEntryHandler } from "./application/commands/post-order-cancellation-journal-entry.handler";
import { PostPayrollJournalEntryHandler } from "./application/commands/post-payroll-journal-entry.handler";
import { PostShiftVarianceJournalEntryHandler } from "./application/commands/post-shift-variance-journal-entry.handler";
import { PostShiftShortageAdvanceJournalEntryHandler } from "./application/commands/post-shift-shortage-advance-journal-entry.handler";
import type { ShiftShortageChargedEvent } from "../shifts/domain/events/shift-shortage-charged.event";
import type { PayrollAdjustmentCancelledEvent } from "../hr-payroll/domain/events/payroll-adjustment-cancelled.event";
import { PostGoodsReceiptApJournalEntryHandler } from "./application/commands/post-goods-receipt-ap-journal-entry.handler";
import { PostDriverSettlementVarianceJournalEntryHandler } from "./application/commands/post-driver-settlement-variance-journal-entry.handler";
import { PostDriverWageJournalEntryHandler } from "./application/commands/post-driver-wage-journal-entry.handler";
import { PostStocktakeVarianceJournalEntryHandler } from "./application/commands/post-stocktake-variance-journal-entry.handler";
import { PostOpeningBalanceJournalEntryHandler } from "./application/commands/post-opening-balance-journal-entry.handler";
import { PostConversionOrderJournalEntryHandler } from "./application/commands/post-conversion-order-journal-entry.handler";
import { PostCashDrawerEntryJournalEntryHandler } from "./application/commands/post-cash-drawer-entry-journal-entry.handler";
import { PostPurchaseJournalEntryHandler } from "./application/commands/post-purchase-journal-entry.handler";
import { PostOrderCogsJournalEntryHandler } from "./application/commands/post-order-cogs-journal-entry.handler";
import { PostPayrollReversalJournalEntryHandler } from "./application/commands/post-payroll-reversal-journal-entry.handler";
import { PostPaymentAdjustmentJournalEntryHandler } from "./application/commands/post-payment-adjustment-journal-entry.handler";
import type { PaymentAdjustmentApprovedEvent } from "../payment-control/domain/events/payment-adjustment-approved.event";
import { AccountingRepairService } from "./application/services/accounting-repair.service";
import { AccountingPostingService } from "./application/services/accounting-posting.service";
import { PostingAccountsService } from "./application/services/posting-accounts.service";
import { POSTING_ACCOUNT_RESOLVER } from "./domain/ports/posting-account-resolver.port";
import { PostingAccountResolver } from "./infrastructure/persistence/posting-account.resolver";
import { CompaniesModule } from "../companies/companies.module";
import type { PayrollRunCancelledEvent } from "../hr-payroll/domain/events/payroll-run-cancelled.event";
import { ListAccountsHandler } from "./application/queries/list-accounts.handler";
import { ListJournalEntriesHandler } from "./application/queries/list-journal-entries.handler";
import { GetTrialBalanceHandler } from "./application/queries/get-trial-balance.handler";
import { GetGeneralLedgerHandler } from "./application/queries/get-general-ledger.handler";
import { GetIncomeStatementHandler } from "./application/queries/get-income-statement.handler";
import { ListPeriodsHandler } from "./application/queries/list-periods.handler";
import { ListFiscalYearClosingsHandler } from "./application/queries/list-fiscal-year-closings.handler";
import { AccountingController } from "./api/accounting.controller";
import type { OrderRegisteredEvent } from "../orders/domain/events/order-registered.event";
import type { OrderCancelledEvent } from "../orders/domain/events/order-cancelled.event";
import type { PayrollRunApprovedEvent } from "../hr-payroll/domain/events/payroll-run-approved.event";
import type { ShiftClosedEvent } from "../shifts/domain/events/shift-closed.event";
import type { CashDrawerEntryRegisteredEvent } from "../shifts/domain/events/cash-drawer-entry-registered.event";
import type { GoodsReceiptConfirmedEvent } from "../procurement/domain/events/goods-receipt-confirmed.event";
import type { DriverSettlementCreatedEvent } from "../delivery/domain/events/driver-settlement-created.event";
import type { DriverAttendanceShiftClosedEvent } from "../delivery/domain/events/driver-attendance-shift-closed.event";
import type { StocktakeCommittedEvent } from "../inventory/domain/events/stocktake-committed.event";
import type { OpeningBalancePostedEvent } from "../inventory/domain/events/opening-balance-posted.event";
import type { OpeningBalanceReversedEvent } from "../inventory/domain/events/opening-balance-reversed.event";
import type { ConversionOrderCompletedEvent } from "../production/domain/events/conversion-order-completed.event";
import type { PurchaseConfirmedEvent } from "../purchases/domain/events/purchase-confirmed.event";

@Module({
  imports: [IdentityAccessModule, CompaniesModule],
  controllers: [AccountingController, MonthEndController, ReceivablesTaxController],
  providers: [
    { provide: ACCOUNT_REPOSITORY, useClass: AccountRepository },
    { provide: JOURNAL_ENTRY_REPOSITORY, useClass: JournalEntryRepository },
    { provide: ACCOUNTING_REPORTS_READER, useClass: AccountingReportsReader },
    { provide: ACCOUNTING_PERIOD_REPOSITORY, useClass: AccountingPeriodRepository },
    { provide: FISCAL_YEAR_CLOSING_REPOSITORY, useClass: FiscalYearClosingRepository },
    { provide: POSTING_ACCOUNT_RESOLVER, useClass: PostingAccountResolver },
    PostingAccountsService,
    RegisterAccountHandler,
    UpdateAccountHandler,
    GetBalanceSheetHandler,
    RegisterJournalEntryHandler,
    PostJournalEntryHandler,
    ReverseJournalEntryHandler,
    ClosePeriodHandler,
    CloseFiscalYearHandler,
    PostOrderSaleJournalEntryHandler,
    PostOrderCancellationJournalEntryHandler,
    PostPayrollJournalEntryHandler,
    PostShiftVarianceJournalEntryHandler,
    PostShiftShortageAdvanceJournalEntryHandler,
    PostGoodsReceiptApJournalEntryHandler,
    PostDriverSettlementVarianceJournalEntryHandler,
    PostDriverWageJournalEntryHandler,
    PostStocktakeVarianceJournalEntryHandler,
    PostOpeningBalanceJournalEntryHandler,
    PostConversionOrderJournalEntryHandler,
    PostCashDrawerEntryJournalEntryHandler,
    PostPurchaseJournalEntryHandler,
    PostOrderCogsJournalEntryHandler,
    PostPayrollReversalJournalEntryHandler,
    PostPaymentAdjustmentJournalEntryHandler,
    AccountingPostingService,
    SalePostingAccountsService,
    BalanceTransferService,
    WalletReconciliationService,
    BranchProfitabilityService,
    FiscalYearService,
    FixedAssetsService,
    CashFlowService,
    SupplierAgingService,
    BudgetService,
    VatService,
    RecurringEntriesService,
    CostCenterService,
    WithholdingTaxService,
    CreditCustomersService,
    CustodyService,
    BankReconciliationService,
    AmortizationService,
    AccountingRepairService,
    ListAccountsHandler,
    ListJournalEntriesHandler,
    GetTrialBalanceHandler,
    GetGeneralLedgerHandler,
    GetIncomeStatementHandler,
    ListPeriodsHandler,
    ListFiscalYearClosingsHandler,
  ],
  exports: [ACCOUNT_REPOSITORY, JOURNAL_ENTRY_REPOSITORY, RegisterJournalEntryHandler, ReverseJournalEntryHandler, AccountingPostingService, CompaniesModule],
})
export class AccountingModule implements OnModuleInit {
  constructor(
    private readonly eventBus: EventBusService,
    private readonly postOrderSaleJournalEntry: PostOrderSaleJournalEntryHandler,
    private readonly postOrderCancellationJournalEntry: PostOrderCancellationJournalEntryHandler,
    private readonly postPayrollJournalEntry: PostPayrollJournalEntryHandler,
    private readonly postShiftVarianceJournalEntry: PostShiftVarianceJournalEntryHandler,
    private readonly postShiftShortageAdvanceJournalEntry: PostShiftShortageAdvanceJournalEntryHandler,
    private readonly postGoodsReceiptApJournalEntry: PostGoodsReceiptApJournalEntryHandler,
    private readonly postDriverSettlementVarianceJournalEntry: PostDriverSettlementVarianceJournalEntryHandler,
    private readonly postDriverWageJournalEntry: PostDriverWageJournalEntryHandler,
    private readonly postStocktakeVarianceJournalEntry: PostStocktakeVarianceJournalEntryHandler,
    private readonly postConversionOrderJournalEntry: PostConversionOrderJournalEntryHandler,
    private readonly postCashDrawerEntryJournalEntry: PostCashDrawerEntryJournalEntryHandler,
    private readonly postPurchaseJournalEntry: PostPurchaseJournalEntryHandler,
    private readonly postOrderCogsJournalEntry: PostOrderCogsJournalEntryHandler,
    private readonly postPayrollReversalJournalEntry: PostPayrollReversalJournalEntryHandler,
    private readonly postPaymentAdjustmentJournalEntry: PostPaymentAdjustmentJournalEntryHandler,
    private readonly postOpeningBalanceJournalEntry: PostOpeningBalanceJournalEntryHandler
  ) {}

  onModuleInit(): void {
    this.eventBus.subscribe<OrderRegisteredEvent>("OrderRegistered", (event) =>
      this.postOrderSaleJournalEntry.handle(event),
      { critical: true }
    );
    this.eventBus.subscribe<OrderRegisteredEvent>("OrderRegistered", (event) => this.postOrderCogsJournalEntry.handle(event), { critical: true });
    this.eventBus.subscribe<OrderCancelledEvent>("OrderCancelled", (event) =>
      this.postOrderCancellationJournalEntry.handle(event),
      { critical: true }
    );
    this.eventBus.subscribe<PayrollRunApprovedEvent>("PayrollRunApproved", (event) =>
      this.postPayrollJournalEntry.handle(event),
      { critical: true }
    );
    this.eventBus.subscribe<PaymentAdjustmentApprovedEvent>("PaymentAdjustmentApproved", (event) => this.postPaymentAdjustmentJournalEntry.handle(event), { critical: true });
    this.eventBus.subscribe<PayrollRunCancelledEvent>("PayrollRunCancelled", (event) => this.postPayrollReversalJournalEntry.handle(event), { critical: true });
    this.eventBus.subscribe<ShiftClosedEvent>("ShiftClosed", (event) =>
      this.postShiftVarianceJournalEntry.handle(event),
      { critical: true }
    );
    this.eventBus.subscribe<ShiftShortageChargedEvent>("ShiftShortageCharged", (event) => this.postShiftShortageAdvanceJournalEntry.handle(event), { critical: true });
    this.eventBus.subscribe<PayrollAdjustmentCancelledEvent>("PayrollAdjustmentCancelled", (event) => this.postShiftShortageAdvanceJournalEntry.reverse(event), { critical: true });
    this.eventBus.subscribe<GoodsReceiptConfirmedEvent>("GoodsReceiptConfirmed", (event) =>
      this.postGoodsReceiptApJournalEntry.handle(event),
      { critical: true }
    );
    this.eventBus.subscribe<DriverSettlementCreatedEvent>("DriverSettlementCreated", (event) =>
      this.postDriverSettlementVarianceJournalEntry.handle(event),
      { critical: true }
    );
    this.eventBus.subscribe<DriverAttendanceShiftClosedEvent>("DriverAttendanceShiftClosed", (event) =>
      this.postDriverWageJournalEntry.handle(event),
      { critical: true }
    );
    this.eventBus.subscribe<StocktakeCommittedEvent>("StocktakeCommitted", (event) =>
      this.postStocktakeVarianceJournalEntry.handle(event),
      { critical: true }
    );
    this.eventBus.subscribe<OpeningBalancePostedEvent>("OpeningBalancePosted", (event) => this.postOpeningBalanceJournalEntry.handle(event), { critical: true });
    this.eventBus.subscribe<OpeningBalanceReversedEvent>("OpeningBalanceReversed", (event) => this.postOpeningBalanceJournalEntry.reverse(event), { critical: true });
    this.eventBus.subscribe<ConversionOrderCompletedEvent>("ConversionOrderCompleted", (event) =>
      this.postConversionOrderJournalEntry.handle(event),
      { critical: true }
    );
    this.eventBus.subscribe<CashDrawerEntryRegisteredEvent>("CashDrawerEntryRegistered", (event) =>
      this.postCashDrawerEntryJournalEntry.handle(event),
      { critical: true }
    );
    this.eventBus.subscribe<PurchaseConfirmedEvent>("PurchaseConfirmed", (event) =>
      this.postPurchaseJournalEntry.handle(event),
      { critical: true }
    );
  }
}
