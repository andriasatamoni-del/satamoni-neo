import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Req, UseFilters, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { RegisterAccountHandler } from "../application/commands/register-account.handler";
import { RegisterJournalEntryHandler } from "../application/commands/register-journal-entry.handler";
import { PostJournalEntryHandler } from "../application/commands/post-journal-entry.handler";
import { ReverseJournalEntryHandler } from "../application/commands/reverse-journal-entry.handler";
import { ClosePeriodHandler } from "../application/commands/close-period.handler";
import { CloseFiscalYearHandler } from "../application/commands/close-fiscal-year.handler";
import { ListAccountsHandler } from "../application/queries/list-accounts.handler";
import { ListJournalEntriesHandler } from "../application/queries/list-journal-entries.handler";
import { GetTrialBalanceHandler } from "../application/queries/get-trial-balance.handler";
import { GetGeneralLedgerHandler } from "../application/queries/get-general-ledger.handler";
import { GetIncomeStatementHandler } from "../application/queries/get-income-statement.handler";
import { GetBalanceSheetHandler } from "../application/queries/get-balance-sheet.handler";
import { UpdateAccountHandler } from "../application/commands/update-account.handler";
import { UpdateAccountDto } from "./dto/update-account.dto";
import { ListPeriodsHandler } from "../application/queries/list-periods.handler";
import { ListFiscalYearClosingsHandler } from "../application/queries/list-fiscal-year-closings.handler";
import { AccountingRepairService } from "../application/services/accounting-repair.service";
import { RepairJournalsDto } from "./dto/repair-journals.dto";
import type { GapKind } from "../infrastructure/persistence/journal-coverage";
import {
  BranchScopeGuard,
  BranchScoped,
  BranchResource,
  CurrentBranchScope,
  requireCompanyWide,
  scopedBranchId,
  type BranchScope,
} from "../../../shared/authorization/branch-scope";
import { listResponse, splitListQuery, ListQueryDto, pageRequestOf } from "../../../shared/http/list-query.dto";
import { ListJournalEntriesQueryDto } from "./dto/list-journal-entries-query.dto";
import { businessDate, businessDateString } from "../../../shared/time/business-date";
import { RegisterAccountDto } from "./dto/register-account.dto";
import { RegisterJournalEntryDto } from "./dto/register-journal-entry.dto";
import { ReverseJournalEntryDto } from "./dto/reverse-journal-entry.dto";
import { CloseFiscalYearDto } from "./dto/close-fiscal-year.dto";
import { JwtAuthGuard } from "../../identity-access/api/guards/jwt-auth.guard";
import { PermissionsGuard } from "../../identity-access/api/guards/permissions.guard";
import { RequirePermission } from "../../identity-access/api/guards/require-permission.decorator";
import type { AuthenticatedUser } from "../../identity-access/api/types";
import { AccountingDomainErrorFilter } from "./filters/domain-error.filter";
import type { Account } from "../domain/account.aggregate";
import type { JournalEntry } from "../domain/journal-entry.aggregate";
import type { AccountingPeriod } from "../domain/accounting-period.aggregate";
import type { FiscalYearClosing } from "../domain/fiscal-year-closing.aggregate";
import { PERMISSION } from "../../identity-access/domain/permission";
import { CompanyScopeService } from "../../companies/application/company-scope.service";
import { PostingAccountsService } from "../application/services/posting-accounts.service";
import { BalanceTransferService } from "../application/services/balance-transfer.service";
import { ExecuteBalanceTransferDto } from "./dto/balance-transfer.dto";
import { WALLET_CHANNELS, WalletReconciliationService, type WalletChannel } from "../application/services/wallet-reconciliation.service";
import { WalletTransferDto } from "./dto/wallet-reconciliation.dto";
import { BranchProfitabilityService } from "../application/services/branch-profitability.service";
import { FiscalYearService } from "../application/services/fiscal-year.service";
import { ReopenFiscalYearDto } from "./dto/reopen-fiscal-year.dto";
import { FixedAssetsService } from "../application/services/fixed-assets.service";
import { CashFlowService } from "../application/services/cash-flow.service";
import { SupplierAgingService } from "../application/services/supplier-aging.service";
import { BudgetService } from "../application/services/budget.service";
import { VatService } from "../application/services/vat.service";
import { RegisterVatDocumentDto, SaveBudgetDto, VoidVatDocumentDto } from "./dto/budget-vat.dto";
import { DepreciationRunDto, DisposeFixedAssetDto, RegisterFixedAssetDto } from "./dto/fixed-assets.dto";
import { SetPostingAccountDto, ClearPostingAccountDto, ApplyPostingDefaultsDto } from "./dto/posting-account.dto";

type AuthedRequest = Request & { user: AuthenticatedUser };

@Controller("accounting")
@UseGuards(JwtAuthGuard, PermissionsGuard, BranchScopeGuard)
@UseFilters(AccountingDomainErrorFilter)
export class AccountingController {
  constructor(
    private readonly registerAccount: RegisterAccountHandler,
    private readonly registerJournalEntry: RegisterJournalEntryHandler,
    private readonly postJournalEntry: PostJournalEntryHandler,
    private readonly reverseJournalEntry: ReverseJournalEntryHandler,
    private readonly listAccounts: ListAccountsHandler,
    private readonly listJournalEntries: ListJournalEntriesHandler,
    private readonly getTrialBalance: GetTrialBalanceHandler,
    private readonly getGeneralLedger: GetGeneralLedgerHandler,
    private readonly getIncomeStatement: GetIncomeStatementHandler,
    private readonly closePeriod: ClosePeriodHandler,
    private readonly closeFiscalYear: CloseFiscalYearHandler,
    private readonly listPeriods: ListPeriodsHandler,
    private readonly listFiscalYearClosings: ListFiscalYearClosingsHandler,
    private readonly repairService: AccountingRepairService,
    private readonly companyScope: CompanyScopeService,
    private readonly postingAccounts: PostingAccountsService,
    private readonly balanceTransfer: BalanceTransferService,
    private readonly walletReconciliation: WalletReconciliationService,
    private readonly branchProfitability: BranchProfitabilityService,
    private readonly fiscalYear: FiscalYearService,
    private readonly fixedAssets: FixedAssetsService,
    private readonly cashFlow: CashFlowService,
    private readonly supplierAging: SupplierAgingService,
    private readonly budget: BudgetService,
    private readonly vat: VatService,
    private readonly updateAccount: UpdateAccountHandler,
    private readonly getBalanceSheet: GetBalanceSheetHandler
  ) {}

  @Get("accounts")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async accounts(@Query() query: ListQueryDto, @Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    const page = pageRequestOf(query);
    const { rows, total } = await this.listAccounts.execute(page, await this.companyScope.filterFor(req.user, companyId));
    return listResponse(rows.map(toPublicAccount), total, page);
  }

  @Post("accounts")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async createAccount(@Body() dto: RegisterAccountDto, @Req() req: AuthedRequest) {
    const companyId = await this.companyScope.requireOne(req.user, dto.companyId);
    return toPublicAccount(await this.registerAccount.execute({ ...dto, companyId }));
  }

  @Patch("accounts/:id")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async editAccount(@Param("id") id: string, @Body() dto: UpdateAccountDto, @Req() req: AuthedRequest) {
    const account = await this.updateAccount.load(id);
    await this.companyScope.assertCanAccess(req.user, account.companyId ?? "");
    return toPublicAccount(await this.updateAccount.execute({ ...dto, accountId: id }, account));
  }

  @Get("journal-entries")
  @BranchScoped()
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async journalEntries(@Query() query: ListJournalEntriesQueryDto, @CurrentBranchScope() scope: BranchScope, @Req() req: AuthedRequest) {
    const { page, filter } = splitListQuery(query);
    const companyId = (await this.companyScope.filterFor(req.user, filter.companyId)) ?? undefined;
    const { entries, total } = await this.listJournalEntries.execute({ ...filter, companyId, branchId: scopedBranchId(scope, filter.branchId) }, page);
    return listResponse(entries.map(toPublicEntry), total, page);
  }

  @Post("journal-entries")
  @BranchScoped()
  @RequirePermission(PERMISSION.ACCOUNTING_CREATE)
  async createJournalEntry(@Body() dto: RegisterJournalEntryDto, @Req() req: AuthedRequest) {
    const companyId = dto.branchId && !dto.companyId ? undefined : await this.companyScope.requireOne(req.user, dto.companyId);
    return toPublicEntry(
      await this.registerJournalEntry.execute({
        ...dto,
        companyId,
        sourceType: "manual",
        entryDate: dto.entryDate ? new Date(dto.entryDate) : undefined,
        createdBy: req.user.id,
      })
    );
  }

  @Post("journal-entries/:id/post")
  @BranchScoped()
  @BranchResource("journal_entries")
  @RequirePermission(PERMISSION.ACCOUNTING_POST)
  async postJournalEntryRoute(@Param("id") id: string, @Req() req: AuthedRequest) {
    return toPublicEntry(await this.postJournalEntry.execute({ entryId: id, postedBy: req.user.id }));
  }

  @Post("journal-entries/:id/reverse")
  @BranchScoped()
  @BranchResource("journal_entries")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async reverse(@Param("id") id: string, @Body() dto: ReverseJournalEntryDto, @Req() req: AuthedRequest) {
    return toPublicEntry(await this.reverseJournalEntry.execute({ entryId: id, reversedBy: req.user.id, reason: dto.reason }));
  }

  @Get("reports/trial-balance")
  @BranchScoped()
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async trialBalance(
    @Query("asOf") asOf: string | undefined,
    @Query("branchId") branchId: string | undefined,
    @Query("companyId") companyId: string | undefined,
    @Req() req: AuthedRequest
  ) {
    const company = await this.companyScope.filterFor(req.user, companyId);
    return this.getTrialBalance.execute(asOf ? utcMidnight(asOf) : businessDate(), branchId ?? null, company);
  }

  @Get("reports/general-ledger")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async generalLedger(
    @Query("accountId") accountId: string,
    @Query("from") from: string | undefined,
    @Query("to") to: string | undefined,
    @Req() req: AuthedRequest
  ) {
    requireCompanyWide(req.user);
    const range = resolveReportRange(from, to, DEFAULT_GENERAL_LEDGER_RANGE_DAYS);
    const ledger = await this.getGeneralLedger.execute(accountId, range.fromTs, range.toTs);
    await this.companyScope.assertCanAccess(req.user, ledger.account.companyId);
    return ledger;
  }

  @Get("reports/income-statement")
  @BranchScoped()
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async incomeStatement(
    @Query("from") from: string | undefined,
    @Query("to") to: string | undefined,
    @Query("branchId") branchId: string | undefined,
    @Query("companyId") companyId: string | undefined,
    @Req() req: AuthedRequest
  ) {
    const range = resolveReportRange(from, to, DEFAULT_INCOME_STATEMENT_RANGE_DAYS);
    const company = await this.companyScope.filterFor(req.user, companyId);
    return this.getIncomeStatement.execute(range.fromTs, range.toTs, branchId ?? null, company);
  }

  @Get("reports/branch-profitability")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async branchProfitabilityReport(
    @Query("from") from: string | undefined,
    @Query("to") to: string | undefined,
    @Query("allocation") allocation: string | undefined,
    @Query("companyId") companyId: string | undefined,
    @Req() req: AuthedRequest
  ) {
    requireCompanyWide(req.user);
    const company = await this.companyScope.requireOne(req.user, companyId);
    const range = resolveReportRange(from, to, DEFAULT_INCOME_STATEMENT_RANGE_DAYS);
    if (range.fromTs > range.toTs) throw new BadRequestException("تاريخ البداية بعد تاريخ النهاية");
    return this.branchProfitability.report(company, range.fromTs, range.toTs, allocation === "revenue" ? "revenue" : "none");
  }

  @Get("reports/cash-flow")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async cashFlowReport(
    @Query("from") from: string | undefined,
    @Query("to") to: string | undefined,
    @Query("companyId") companyId: string | undefined,
    @Req() req: AuthedRequest
  ) {
    requireCompanyWide(req.user);
    const company = await this.companyScope.requireOne(req.user, companyId);
    const range = resolveReportRange(from, to, DEFAULT_INCOME_STATEMENT_RANGE_DAYS);
    if (range.fromTs > range.toTs) throw new BadRequestException("تاريخ البداية بعد تاريخ النهاية");
    return this.cashFlow.report(company, range.fromTs, range.toTs);
  }

  @Get("reports/supplier-aging")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async supplierAgingReport(@Query("asOf") asOf: string | undefined, @Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    if (asOf && !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new BadRequestException("التاريخ لازم يكون بالشكل YYYY-MM-DD");
    return this.supplierAging.report(await this.companyScope.requireOne(req.user, companyId), asOf ? utcMidnight(asOf) : businessDate());
  }

  @Get("budget")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async getBudget(@Query("year") year: string | undefined, @Query("branchId") branchId: string | undefined, @Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    return this.budget.get(await this.companyScope.requireOne(req.user, companyId), parseYear(year), branchId || null);
  }

  @Put("budget")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async saveBudget(@Body() dto: SaveBudgetDto, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    const company = await this.companyScope.requireOne(req.user, dto.companyId);
    return this.budget.save({ companyId: company, year: dto.year, branchId: dto.branchId ?? null, lines: dto.lines, by: req.user.id });
  }

  @Get("reports/budget-vs-actual")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async budgetVsActual(
    @Query("year") year: string | undefined,
    @Query("fromMonth") fromMonth: string | undefined,
    @Query("toMonth") toMonth: string | undefined,
    @Query("branchId") branchId: string | undefined,
    @Query("companyId") companyId: string | undefined,
    @Req() req: AuthedRequest
  ) {
    requireCompanyWide(req.user);
    const company = await this.companyScope.requireOne(req.user, companyId);
    return this.budget.vsActual(company, parseYear(year), fromMonth ? Number(fromMonth) : 1, toMonth ? Number(toMonth) : 12, branchId || null);
  }

  @Get("vat/report")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async vatReport(@Query("from") from: string | undefined, @Query("to") to: string | undefined, @Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    const re = /^\d{4}-(0[1-9]|1[0-2])$/;
    if (!from || !re.test(from) || (to && !re.test(to))) throw new BadRequestException("الشهر لازم يكون بالشكل YYYY-MM");
    return this.vat.report(await this.companyScope.requireOne(req.user, companyId), from, to || from);
  }

  @Post("vat/documents")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async registerVatDocument(@Body() dto: RegisterVatDocumentDto, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    const company = await this.companyScope.requireOne(req.user, dto.companyId);
    return this.vat.register({
      companyId: company,
      kind: dto.kind,
      date: utcMidnight(dto.date.slice(0, 10)),
      period: dto.period ?? null,
      branchId: dto.branchId ?? null,
      documentNumber: dto.documentNumber ?? null,
      partyName: dto.partyName ?? null,
      supplierId: dto.supplierId ?? null,
      netAmount: dto.netAmount ?? 0,
      vatAmount: dto.vatAmount,
      rate: dto.rate ?? null,
      counterAccountId: dto.counterAccountId ?? null,
      notes: dto.notes ?? null,
      by: req.user.id,
    });
  }

  @Post("vat/documents/:id/void")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async voidVatDocument(@Param("id") id: string, @Body() dto: VoidVatDocumentDto, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    await this.vat.void(await this.companyScope.requireOne(req.user, dto.companyId), id, dto.reason, req.user.id);
    return { ok: true };
  }

  @Get("fixed-assets")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async listFixedAssets(@Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    return this.fixedAssets.list(await this.companyScope.requireOne(req.user, companyId));
  }

  @Post("fixed-assets")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async registerFixedAsset(@Body() dto: RegisterFixedAssetDto, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    const company = await this.companyScope.requireOne(req.user, dto.companyId);
    return this.fixedAssets.register({
      companyId: company,
      name: dto.name.trim(),
      branchId: dto.branchId ?? null,
      assetAccountId: dto.assetAccountId,
      acquisitionDate: utcMidnight(dto.acquisitionDate.slice(0, 10)),
      cost: dto.cost,
      salvageValue: dto.salvageValue ?? 0,
      usefulLifeMonths: dto.usefulLifeMonths,
      depreciationStart: dto.depreciationStart ? utcMidnight(`${dto.depreciationStart.slice(0, 7)}-01`) : null,
      openingAccumulated: dto.openingAccumulated ?? 0,
      paymentAccountId: dto.paymentAccountId ?? null,
      notes: dto.notes?.trim() || null,
      by: req.user.id,
    });
  }

  @Delete("fixed-assets/:id")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async removeFixedAsset(@Param("id") id: string, @Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    await this.fixedAssets.remove(await this.companyScope.requireOne(req.user, companyId), id, req.user.id);
    return { ok: true };
  }

  @Post("fixed-assets/:id/dispose")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async disposeFixedAsset(@Param("id") id: string, @Body() dto: DisposeFixedAssetDto, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    const company = await this.companyScope.requireOne(req.user, dto.companyId);
    return this.fixedAssets.dispose({
      companyId: company,
      assetId: id,
      disposalDate: utcMidnight(dto.disposalDate.slice(0, 10)),
      proceeds: dto.proceeds,
      proceedsAccountId: dto.proceedsAccountId ?? null,
      by: req.user.id,
    });
  }

  @Get("depreciation/preview")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async depreciationPreview(@Query("period") period: string | undefined, @Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    if (!period || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new BadRequestException("الشهر لازم يكون بالشكل YYYY-MM");
    return this.fixedAssets.preview(await this.companyScope.requireOne(req.user, companyId), period);
  }

  @Post("depreciation/run")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async runDepreciation(@Body() dto: DepreciationRunDto, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    return this.fixedAssets.run(await this.companyScope.requireOne(req.user, dto.companyId), dto.period, req.user.id);
  }

  @Post("depreciation/undo")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async undoDepreciation(@Body() dto: DepreciationRunDto, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    return this.fixedAssets.undo(await this.companyScope.requireOne(req.user, dto.companyId), dto.period, req.user.id);
  }

  @Get("reports/balance-sheet")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async balanceSheet(@Query("asOf") asOf: string | undefined, @Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    const company = await this.companyScope.requireOne(req.user, companyId);
    return this.getBalanceSheet.execute(asOf ? utcMidnight(asOf) : businessDate(), company);
  }

  @Get("periods")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async periods(@Query("year") year: string | undefined) {
    return (await this.listPeriods.execute(year ? { year: Number(year) } : undefined)).map(toPublicPeriod);
  }

  @Post("periods/:year/:month/close")
  @RequirePermission(PERMISSION.ACCOUNTING_CLOSE_PERIOD)
  async closeAccountingPeriod(
    @Param("year") year: string,
    @Param("month") month: string,
    @Req() req: AuthedRequest
  ) {
    const y = Number(year);
    const m = Number(month);
    if (!y || m < 1 || m > 12) throw new BadRequestException("سنة/شهر غير صحيحين");
    return toPublicPeriod(await this.closePeriod.execute({ year: y, month: m, closedBy: req.user.id }));
  }

  @Get("fiscal-year-closings")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async fiscalYearClosings(@Query() query: ListQueryDto, @Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    const page = pageRequestOf(query);
    const { rows, total } = await this.listFiscalYearClosings.execute(page, await this.companyScope.filterFor(req.user, companyId));
    return listResponse(rows.map(toPublicFiscalYearClosing), total, page);
  }

  @Get("fiscal-year-closings/preview")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE, PERMISSION.ACCOUNTING_CLOSE_YEAR)
  async fiscalYearPreview(@Query("year") year: string | undefined, @Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    const y = Number(year);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) throw new BadRequestException("السنة مش صحيحة");
    const company = await this.companyScope.requireOne(req.user, companyId);
    return this.fiscalYear.preview(company, y);
  }

  @Post("fiscal-year-closings/:year/reopen")
  @RequirePermission(PERMISSION.ACCOUNTING_CLOSE_YEAR)
  async reopenFiscalYear(@Param("year") year: string, @Body() dto: ReopenFiscalYearDto, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    const y = Number(year);
    if (!Number.isInteger(y)) throw new BadRequestException("السنة مش صحيحة");
    const company = await this.companyScope.requireOne(req.user, dto.companyId);
    return this.fiscalYear.reopen(company, y, req.user.id, dto.reason.trim());
  }

  @Post("fiscal-year-closings")
  @RequirePermission(PERMISSION.ACCOUNTING_CLOSE_YEAR)
  async closeYear(@Body() dto: CloseFiscalYearDto, @Req() req: AuthedRequest) {
    const companyId = await this.companyScope.requireOne(req.user, dto.companyId);
    return toPublicFiscalYearClosing(await this.closeFiscalYear.execute({ year: dto.year, companyId, closedBy: req.user.id }));
  }


  @Get("readiness")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async readiness(@Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    return this.repairService.readiness(await this.companyScope.filterFor(req.user, companyId));
  }

  @Get("wallet-reconciliation")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async walletReconciliationReport(
    @Query("companyId") companyId: string | undefined,
    @Query("channel") channel: string | undefined,
    @Query("from") from: string | undefined,
    @Query("to") to: string | undefined,
    @Req() req: AuthedRequest
  ) {
    requireCompanyWide(req.user);
    const company = await this.companyScope.requireOne(req.user, companyId);
    if (!WALLET_CHANNELS.includes(channel as WalletChannel)) throw new BadRequestException("القناة لازم تكون instapay أو orange_cash");
    const isDate = (d: string | undefined): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d);
    const today = businessDateString();
    const toDate = isDate(to) ? to : today;
    const fromDate = isDate(from) ? from : `${toDate.slice(0, 8)}01`;
    if (fromDate > toDate) throw new BadRequestException("تاريخ البداية بعد تاريخ النهاية");
    return this.walletReconciliation.report(company, channel as WalletChannel, fromDate, toDate);
  }

  @Post("wallet-transfers")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async walletTransfer(@Body() dto: WalletTransferDto, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    const company = await this.companyScope.requireOne(req.user, dto.companyId);
    return this.walletReconciliation.transfer({
      companyId: company,
      channel: dto.channel,
      entryDate: utcMidnight(dto.entryDate.slice(0, 10)),
      amount: dto.amount,
      fee: dto.fee ?? 0,
      toAccountId: dto.toAccountId,
      reference: dto.reference?.trim() || null,
      by: req.user.id,
    });
  }

  @Get("balance-transfer/preview")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async previewBalanceTransfer(@Query("companyId") companyId: string | undefined, @Query("asOf") asOf: string | undefined, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    const company = await this.companyScope.requireOne(req.user, companyId);
    return this.balanceTransfer.preview(company, asOf ? utcMidnight(asOf) : businessDate());
  }

  @Post("balance-transfer")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async executeBalanceTransfer(@Body() dto: ExecuteBalanceTransferDto, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    const company = await this.companyScope.requireOne(req.user, dto.companyId);
    return this.balanceTransfer.execute({
      companyId: company,
      entryDate: utcMidnight(dto.entryDate.slice(0, 10)),
      mappings: dto.mappings.map((m) => ({ fromAccountId: m.fromAccountId, branchId: m.branchId ?? null, toAccountId: m.toAccountId })),
      switchPostingRoles: !!dto.switchPostingRoles,
      deactivateLegacy: !!dto.deactivateLegacy,
      by: req.user.id,
    });
  }

  @Get("posting-accounts")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE, PERMISSION.COMPANIES_MANAGE)
  async listPostingAccounts(@Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    return this.postingAccounts.overview(await this.companyScope.requireOne(req.user, companyId));
  }

  @Put("posting-accounts")
  @RequirePermission(PERMISSION.COMPANIES_MANAGE)
  async setPostingAccount(@Body() dto: SetPostingAccountDto, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    await this.postingAccounts.set({ ...dto, branchId: dto.branchId ?? null, updatedBy: req.user.id });
    return this.postingAccounts.overview(dto.companyId);
  }

  @Delete("posting-accounts")
  @RequirePermission(PERMISSION.COMPANIES_MANAGE)
  async clearPostingAccount(@Query() dto: ClearPostingAccountDto, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    await this.postingAccounts.clear({ ...dto, branchId: dto.branchId ?? null });
    return this.postingAccounts.overview(dto.companyId);
  }

  @Post("posting-accounts/apply-defaults")
  @RequirePermission(PERMISSION.COMPANIES_MANAGE)
  async applyPostingDefaults(@Body() dto: ApplyPostingDefaultsDto, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    await this.postingAccounts.applyDefaults(dto.companyId, { includeManual: !!dto.includeManual, updatedBy: req.user.id });
    return this.postingAccounts.overview(dto.companyId);
  }

  @Get("reports/journal-coverage")
  @BranchScoped()
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async journalCoverage(@Query("branchId") branchId?: string, @Query("kinds") kinds?: string, @Query("limit") limit?: string) {
    return this.repairService.coverage({
      branchId: branchId ?? null,
      kinds: kinds ? (kinds.split(",") as GapKind[]) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get("reports/business-date-drift")
  @RequirePermission(PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE)
  async businessDateDrift(@Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    return this.repairService.businessDateDrift();
  }

  @Post("repair/journals")
  @RequirePermission(PERMISSION.ACCOUNTING_REPAIR)
  async repairJournals(@Body() dto: RepairJournalsDto, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    return this.repairService.repair({ kinds: dto.kinds as GapKind[] | undefined, sourceIds: dto.sourceIds, limit: dto.limit, actorUserId: req.user.id });
  }
}

const DEFAULT_INCOME_STATEMENT_RANGE_DAYS = 30;
const DEFAULT_GENERAL_LEDGER_RANGE_DAYS = 365;

function utcMidnight(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

function resolveReportRange(from: string | undefined, to: string | undefined, defaultDays: number) {
  const toStr = to ?? businessDateString();
  let fromStr = from;
  if (!fromStr) {
    const d = utcMidnight(toStr);
    d.setUTCDate(d.getUTCDate() - (defaultDays - 1));
    fromStr = d.toISOString().slice(0, 10);
  }
  return { fromTs: utcMidnight(fromStr), toTs: utcMidnight(toStr) };
}

function toPublicAccount(account: Account) {
  return {
    id: account.id,
    code: account.code,
    name: account.name,
    nameEn: account.nameEn,
    accountType: account.accountType,
    normalBalance: account.normalBalance,
    isPostable: account.isPostable,
    parentAccountId: account.parentAccountId,
    companyId: account.companyId,
    isActive: account.isActive,
    description: account.description,
    increasesWhen: account.increasesWhen,
    decreasesWhen: account.decreasesWhen,
    example: account.example,
  };
}

function toPublicEntry(entry: JournalEntry) {
  return {
    id: entry.id,
    entryNumber: entry.entryNumber,
    entryDate: entry.entryDate,
    description: entry.description,
    sourceType: entry.sourceType,
    sourceId: entry.sourceId,
    branchId: entry.branchId,
    companyId: entry.companyId,
    status: entry.status,
    lines: entry.lines.map((l) => ({ accountId: l.accountId, debit: l.debit, credit: l.credit, description: l.description })),
    createdBy: entry.createdBy,
    postedBy: entry.postedBy,
    postedAt: entry.postedAt,
    reversedAt: entry.reversedAt,
    reversalOfEntryId: entry.reversalOfEntryId,
    reversalReason: entry.reversalReason,
  };
}

function toPublicPeriod(period: AccountingPeriod) {
  return { year: period.year, month: period.month, status: period.status, closedBy: period.closedBy, closedAt: period.closedAt };
}

function toPublicFiscalYearClosing(closing: FiscalYearClosing) {
  return {
    id: closing.id,
    year: closing.year,
    netIncome: closing.netIncome,
    closedBy: closing.closedBy,
    closedAt: closing.closedAt,
    journalEntryId: closing.journalEntryId,
    companyId: closing.companyId,
  };
}

function parseYear(year: string | undefined): number {
  const y = year ? Number(year) : Number(businessDateString().slice(0, 4));
  if (!Number.isInteger(y) || y < 2000 || y > 2100) throw new BadRequestException("السنة غلط");
  return y;
}
