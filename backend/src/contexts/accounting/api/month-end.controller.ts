import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, Req, UseFilters, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { BranchScopeGuard, requireCompanyWide } from "../../../shared/authorization/branch-scope";
import { JwtAuthGuard } from "../../identity-access/api/guards/jwt-auth.guard";
import { PermissionsGuard } from "../../identity-access/api/guards/permissions.guard";
import { RequirePermission } from "../../identity-access/api/guards/require-permission.decorator";
import type { AuthenticatedUser } from "../../identity-access/api/types";
import { PERMISSION } from "../../identity-access/domain/permission";
import { CompanyScopeService } from "../../companies/application/company-scope.service";
import { AccountingDomainErrorFilter } from "./filters/domain-error.filter";
import { RecurringEntriesService, type RecurringInput } from "../application/services/recurring-entries.service";
import { CustodyService } from "../application/services/custody.service";
import { BankReconciliationService } from "../application/services/bank-reconciliation.service";
import { AmortizationService } from "../application/services/amortization.service";
import {
  AmortizationRunDto,
  AutoMatchDto,
  CompanyDto,
  CreateAmortizationDto,
  ImportStatementDto,
  MatchStatementLineDto,
  PostStatementLineDto,
  RecordCustodyDto,
  RunRecurringDto,
  SaveCustodyHolderDto,
  SaveRecurringEntryDto,
  SettleAccrualDto,
  StatementBalanceDto,
  VoidWithReasonDto,
} from "./dto/month-end.dto";

type AuthedRequest = Request & { user: AuthenticatedUser };
const VIEW = [PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE] as const;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const utcMidnight = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00.000Z`);

function period(p: string | undefined): string {
  if (!p || !PERIOD.test(p)) throw new BadRequestException("الشهر لازم يكون بالشكل YYYY-MM");
  return p;
}

function recurringInput(dto: SaveRecurringEntryDto): RecurringInput {
  return {
    name: dto.name,
    branchId: dto.branchId ?? null,
    debitAccountId: dto.debitAccountId,
    creditAccountId: dto.creditAccountId,
    amount: dto.amount,
    variableAmount: dto.variableAmount ?? false,
    dayOfMonth: dto.dayOfMonth,
    startPeriod: dto.startPeriod,
    endPeriod: dto.endPeriod ?? null,
    isActive: dto.isActive ?? true,
    notes: dto.notes ?? null,
  };
}

// عمليات آخر الشهر: القيود المتكررة، العُهد، تسوية البنك، المصروفات المقدمة والمستحقة. كلها على مستوى الشركة.
@Controller("accounting")
@UseGuards(JwtAuthGuard, PermissionsGuard, BranchScopeGuard)
@UseFilters(AccountingDomainErrorFilter)
export class MonthEndController {
  constructor(
    private readonly companyScope: CompanyScopeService,
    private readonly recurring: RecurringEntriesService,
    private readonly custody: CustodyService,
    private readonly bank: BankReconciliationService,
    private readonly amortization: AmortizationService
  ) {}

  private async company(req: AuthedRequest, companyId: string | undefined): Promise<string> {
    requireCompanyWide(req.user);
    return this.companyScope.requireOne(req.user, companyId);
  }

  // ---------- القيود المتكررة ----------
  @Get("recurring-entries")
  @RequirePermission(...VIEW)
  async listRecurring(@Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    return this.recurring.list(await this.company(req, companyId));
  }

  @Post("recurring-entries")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async createRecurring(@Body() dto: SaveRecurringEntryDto, @Req() req: AuthedRequest) {
    return this.recurring.create(await this.company(req, dto.companyId), recurringInput(dto), req.user.id);
  }

  @Put("recurring-entries/:id")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async updateRecurring(@Param("id", ParseUUIDPipe) id: string, @Body() dto: SaveRecurringEntryDto, @Req() req: AuthedRequest) {
    return this.recurring.update(await this.company(req, dto.companyId), id, recurringInput(dto));
  }

  @Delete("recurring-entries/:id")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async removeRecurring(@Param("id", ParseUUIDPipe) id: string, @Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    return this.recurring.remove(await this.company(req, companyId), id);
  }

  @Get("recurring-entries/due")
  @RequirePermission(...VIEW)
  async dueRecurring(@Query("period") p: string | undefined, @Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    return this.recurring.due(await this.company(req, companyId), period(p));
  }

  @Post("recurring-entries/run")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async runRecurring(@Body() dto: RunRecurringDto, @Req() req: AuthedRequest) {
    return this.recurring.run(await this.company(req, dto.companyId), dto.period, dto.items, req.user.id);
  }

  @Post("recurring-entries/runs/:runId/undo")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async undoRecurring(@Param("runId", ParseUUIDPipe) runId: string, @Body() dto: CompanyDto, @Req() req: AuthedRequest) {
    await this.recurring.undoRun(await this.company(req, dto.companyId), runId, req.user.id);
    return { ok: true };
  }

  // ---------- العُهد ----------
  @Get("custody")
  @RequirePermission(...VIEW)
  async custodyHolders(@Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    return this.custody.holders(await this.company(req, companyId));
  }

  @Post("custody")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async createHolder(@Body() dto: SaveCustodyHolderDto, @Req() req: AuthedRequest) {
    return this.custody.saveHolder(await this.company(req, dto.companyId), null, holderInput(dto), req.user.id);
  }

  @Put("custody/:id")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async updateHolder(@Param("id", ParseUUIDPipe) id: string, @Body() dto: SaveCustodyHolderDto, @Req() req: AuthedRequest) {
    return this.custody.saveHolder(await this.company(req, dto.companyId), id, holderInput(dto), req.user.id);
  }

  @Get("custody/:id/transactions")
  @RequirePermission(...VIEW)
  async custodyTransactions(@Param("id", ParseUUIDPipe) id: string, @Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    return this.custody.transactions(await this.company(req, companyId), id);
  }

  @Post("custody/:id/transactions")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async recordCustody(@Param("id", ParseUUIDPipe) id: string, @Body() dto: RecordCustodyDto, @Req() req: AuthedRequest) {
    return this.custody.record({
      companyId: await this.company(req, dto.companyId),
      holderId: id,
      kind: dto.kind,
      date: utcMidnight(dto.date),
      amount: dto.amount,
      cashAccountId: dto.cashAccountId ?? null,
      description: dto.description ?? null,
      lines: dto.lines?.map((l) => ({ accountId: l.accountId, amount: l.amount, description: l.description ?? null })),
      by: req.user.id,
    });
  }

  @Post("custody/transactions/:txId/void")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async voidCustody(@Param("txId", ParseUUIDPipe) txId: string, @Body() dto: VoidWithReasonDto, @Req() req: AuthedRequest) {
    await this.custody.void(await this.company(req, dto.companyId), txId, dto.reason, req.user.id);
    return { ok: true };
  }

  // ---------- تسوية البنك ----------
  @Get("bank-reconciliation")
  @RequirePermission(...VIEW)
  async bankReport(
    @Query("accountId", ParseUUIDPipe) accountId: string,
    @Query("period") p: string | undefined,
    @Query("companyId") companyId: string | undefined,
    @Req() req: AuthedRequest
  ) {
    return this.bank.report(await this.company(req, companyId), accountId, period(p));
  }

  @Post("bank-reconciliation/import")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async importStatement(@Body() dto: ImportStatementDto, @Req() req: AuthedRequest) {
    return this.bank.importLines(
      await this.company(req, dto.companyId),
      dto.accountId,
      dto.lines.map((l) => ({ date: l.date, description: l.description ?? null, reference: l.reference ?? null, amount: l.amount })),
      req.user.id
    );
  }

  @Put("bank-reconciliation/balance")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async statementBalance(@Body() dto: StatementBalanceDto, @Req() req: AuthedRequest) {
    await this.bank.setStatementBalance(await this.company(req, dto.companyId), dto.accountId, dto.period, dto.balance ?? null, req.user.id);
    return { ok: true };
  }

  @Post("bank-reconciliation/auto-match")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async autoMatch(@Body() dto: AutoMatchDto, @Req() req: AuthedRequest) {
    return this.bank.autoMatch(await this.company(req, dto.companyId), dto.accountId, dto.period);
  }

  @Post("bank-reconciliation/lines/:id/match")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async matchLine(@Param("id", ParseUUIDPipe) id: string, @Body() dto: MatchStatementLineDto, @Req() req: AuthedRequest) {
    await this.bank.match(await this.company(req, dto.companyId), id, dto.journalLineId);
    return { ok: true };
  }

  @Post("bank-reconciliation/lines/:id/unmatch")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async unmatchLine(@Param("id", ParseUUIDPipe) id: string, @Body() dto: CompanyDto, @Req() req: AuthedRequest) {
    await this.bank.unmatch(await this.company(req, dto.companyId), id);
    return { ok: true };
  }

  @Post("bank-reconciliation/lines/:id/post")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async postLine(@Param("id", ParseUUIDPipe) id: string, @Body() dto: PostStatementLineDto, @Req() req: AuthedRequest) {
    return this.bank.postLine(await this.company(req, dto.companyId), id, dto.counterAccountId, dto.description ?? null, dto.branchId ?? null, req.user.id);
  }

  @Delete("bank-reconciliation/lines/:id")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async deleteLine(@Param("id", ParseUUIDPipe) id: string, @Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    await this.bank.deleteLine(await this.company(req, companyId), id, req.user.id);
    return { ok: true };
  }

  // ---------- المصروفات المقدمة والمستحقة ----------
  @Get("amortization")
  @RequirePermission(...VIEW)
  async listAmortization(@Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    return this.amortization.list(await this.company(req, companyId));
  }

  @Post("amortization")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async createAmortization(@Body() dto: CreateAmortizationDto, @Req() req: AuthedRequest) {
    return this.amortization.create({
      companyId: await this.company(req, dto.companyId),
      kind: dto.kind,
      name: dto.name,
      branchId: dto.branchId ?? null,
      expenseAccountId: dto.expenseAccountId,
      balanceAccountId: dto.balanceAccountId,
      totalAmount: dto.totalAmount,
      startPeriod: dto.startPeriod,
      months: dto.months,
      paymentAccountId: dto.paymentAccountId ?? null,
      paymentDate: dto.paymentDate ? utcMidnight(dto.paymentDate) : null,
      notes: dto.notes ?? null,
      by: req.user.id,
    });
  }

  @Get("amortization/preview")
  @RequirePermission(...VIEW)
  async previewAmortization(@Query("period") p: string | undefined, @Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    return this.amortization.preview(await this.company(req, companyId), period(p));
  }

  @Post("amortization/run")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async runAmortization(@Body() dto: AmortizationRunDto, @Req() req: AuthedRequest) {
    return this.amortization.run(await this.company(req, dto.companyId), dto.period, req.user.id);
  }

  @Post("amortization/:id/undo-last")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async undoAmortization(@Param("id", ParseUUIDPipe) id: string, @Body() dto: CompanyDto, @Req() req: AuthedRequest) {
    return this.amortization.undoLast(await this.company(req, dto.companyId), id, req.user.id);
  }

  @Post("amortization/:id/settle")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async settleAccrual(@Param("id", ParseUUIDPipe) id: string, @Body() dto: SettleAccrualDto, @Req() req: AuthedRequest) {
    return this.amortization.settle(await this.company(req, dto.companyId), id, {
      date: utcMidnight(dto.date),
      amountPaid: dto.amountPaid,
      paymentAccountId: dto.paymentAccountId,
      by: req.user.id,
    });
  }

  @Post("amortization/:id/unsettle")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async unsettleAccrual(@Param("id", ParseUUIDPipe) id: string, @Body() dto: CompanyDto, @Req() req: AuthedRequest) {
    await this.amortization.unsettle(await this.company(req, dto.companyId), id, req.user.id);
    return { ok: true };
  }

  @Post("amortization/:id/cancel")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async cancelAmortization(@Param("id", ParseUUIDPipe) id: string, @Body() dto: CompanyDto, @Req() req: AuthedRequest) {
    return this.amortization.cancel(await this.company(req, dto.companyId), id, req.user.id);
  }

  @Post("amortization/:id/reactivate")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async reactivateAmortization(@Param("id", ParseUUIDPipe) id: string, @Body() dto: CompanyDto, @Req() req: AuthedRequest) {
    await this.amortization.reactivate(await this.company(req, dto.companyId), id);
    return { ok: true };
  }
}

function holderInput(dto: SaveCustodyHolderDto) {
  return { name: dto.name, branchId: dto.branchId ?? null, accountId: dto.accountId, isActive: dto.isActive ?? true, notes: dto.notes ?? null };
}
