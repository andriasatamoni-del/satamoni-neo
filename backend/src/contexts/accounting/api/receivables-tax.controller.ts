import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, Req, UseFilters, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { BranchScopeGuard, requireCompanyWide } from "../../../shared/authorization/branch-scope";
import { businessDateString } from "../../../shared/time/business-date";
import { JwtAuthGuard } from "../../identity-access/api/guards/jwt-auth.guard";
import { PermissionsGuard } from "../../identity-access/api/guards/permissions.guard";
import { RequirePermission } from "../../identity-access/api/guards/require-permission.decorator";
import type { AuthenticatedUser } from "../../identity-access/api/types";
import { PERMISSION } from "../../identity-access/domain/permission";
import { CompanyScopeService } from "../../companies/application/company-scope.service";
import { AccountingDomainErrorFilter } from "./filters/domain-error.filter";
import { CostCenterService } from "../application/services/cost-center.service";
import { WithholdingTaxService } from "../application/services/withholding-tax.service";
import { CreditCustomersService, type CreditCustomerInput } from "../application/services/credit-customers.service";
import { CompanyDto, VoidWithReasonDto } from "./dto/month-end.dto";
import { CreditDocumentDto, RegisterWithholdingDto, SaveCostCenterDto, SaveCreditCustomerDto } from "./dto/receivables-tax.dto";

type AuthedRequest = Request & { user: AuthenticatedUser };
const VIEW = [PERMISSION.ACCOUNTING_VIEW, PERMISSION.ACCOUNTING_MANAGE] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const utcMidnight = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00.000Z`);

function date(d: string | undefined, fallback?: string): string {
  const v = d ?? fallback;
  if (!v || !DATE.test(v)) throw new BadRequestException("التاريخ لازم يكون YYYY-MM-DD");
  return v;
}

function customerInput(dto: SaveCreditCustomerDto): CreditCustomerInput {
  return {
    name: dto.name,
    phone: dto.phone ?? null,
    taxRegistrationNumber: dto.taxRegistrationNumber ?? null,
    address: dto.address ?? null,
    creditLimit: dto.creditLimit ?? null,
    paymentTermsDays: dto.paymentTermsDays,
    accountId: dto.accountId ?? null,
    isActive: dto.isActive,
    notes: dto.notes ?? null,
  };
}

// مراكز التكلفة، ضرايب الخصم والتحصيل، عملاء الآجل. كلها على مستوى الشركة.
@Controller("accounting")
@UseGuards(JwtAuthGuard, PermissionsGuard, BranchScopeGuard)
@UseFilters(AccountingDomainErrorFilter)
export class ReceivablesTaxController {
  constructor(
    private readonly companyScope: CompanyScopeService,
    private readonly costCenters: CostCenterService,
    private readonly wht: WithholdingTaxService,
    private readonly customers: CreditCustomersService
  ) {}

  private async company(req: AuthedRequest, companyId: string | undefined): Promise<string> {
    requireCompanyWide(req.user);
    return this.companyScope.requireOne(req.user, companyId);
  }

  // ---------- مراكز التكلفة ----------
  @Get("cost-centers")
  @RequirePermission(...VIEW)
  async listCostCenters(@Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    return this.costCenters.list(await this.company(req, companyId));
  }

  @Post("cost-centers")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async createCostCenter(@Body() dto: SaveCostCenterDto, @Req() req: AuthedRequest) {
    return this.costCenters.create(await this.company(req, dto.companyId), { code: dto.code, name: dto.name, notes: dto.notes, branchId: dto.branchId }, req.user.id);
  }

  /** مركز تكلفة لكل فرع لسه مالوش مركز — بعدها قيود الفرع التلقائية بتتحسب عليه في التقرير */
  @Post("cost-centers/from-branches")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async costCentersFromBranches(@Body() dto: CompanyDto, @Req() req: AuthedRequest) {
    return this.costCenters.createForBranches(await this.company(req, dto.companyId), req.user.id);
  }

  @Put("cost-centers/:id")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async updateCostCenter(@Param("id", ParseUUIDPipe) id: string, @Body() dto: SaveCostCenterDto, @Req() req: AuthedRequest) {
    return this.costCenters.update(await this.company(req, dto.companyId), id, { code: dto.code, name: dto.name, isActive: dto.isActive, notes: dto.notes, branchId: dto.branchId });
  }

  @Get("reports/cost-centers")
  @RequirePermission(...VIEW)
  async costCenterReport(@Query("from") from: string | undefined, @Query("to") to: string | undefined, @Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    return this.costCenters.report(await this.company(req, companyId), date(from), date(to));
  }

  // ---------- ضرايب الخصم والتحصيل ----------
  @Get("withholding-tax/report")
  @RequirePermission(...VIEW)
  async whtReport(@Query("quarter") quarter: string | undefined, @Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    if (!quarter || !/^\d{4}-Q[1-4]$/.test(quarter)) throw new BadRequestException("الربع لازم يكون بالشكل YYYY-Q1");
    return this.wht.report(await this.company(req, companyId), quarter);
  }

  @Post("withholding-tax/documents")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async registerWht(@Body() dto: RegisterWithholdingDto, @Req() req: AuthedRequest) {
    return this.wht.register({
      companyId: await this.company(req, dto.companyId),
      kind: dto.kind,
      date: utcMidnight(dto.date),
      quarter: dto.quarter ?? null,
      branchId: dto.branchId ?? null,
      documentNumber: dto.documentNumber ?? null,
      partyName: dto.partyName ?? null,
      taxRegistrationNumber: dto.taxRegistrationNumber ?? null,
      supplierId: dto.supplierId ?? null,
      baseAmount: dto.baseAmount ?? 0,
      rate: dto.rate ?? null,
      taxAmount: dto.taxAmount,
      counterAccountId: dto.counterAccountId ?? null,
      notes: dto.notes ?? null,
      by: req.user.id,
    });
  }

  @Post("withholding-tax/documents/:id/void")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async voidWht(@Param("id", ParseUUIDPipe) id: string, @Body() dto: VoidWithReasonDto, @Req() req: AuthedRequest) {
    await this.wht.void(await this.company(req, dto.companyId), id, dto.reason, req.user.id);
    return { ok: true };
  }

  // ---------- عملاء الآجل ----------
  @Get("credit-customers")
  @RequirePermission(...VIEW)
  async listCustomers(@Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    return this.customers.list(await this.company(req, companyId));
  }

  @Post("credit-customers")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async createCustomer(@Body() dto: SaveCreditCustomerDto, @Req() req: AuthedRequest) {
    return this.customers.create(await this.company(req, dto.companyId), customerInput(dto), req.user.id);
  }

  @Put("credit-customers/:id")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async updateCustomer(@Param("id", ParseUUIDPipe) id: string, @Body() dto: SaveCreditCustomerDto, @Req() req: AuthedRequest) {
    return this.customers.update(await this.company(req, dto.companyId), id, customerInput(dto));
  }

  @Get("credit-customers/aging")
  @RequirePermission(...VIEW)
  async aging(@Query("asOf") asOf: string | undefined, @Query("companyId") companyId: string | undefined, @Req() req: AuthedRequest) {
    return this.customers.aging(await this.company(req, companyId), date(asOf, businessDateString()));
  }

  @Get("credit-customers/:id/statement")
  @RequirePermission(...VIEW)
  async statement(
    @Param("id", ParseUUIDPipe) id: string,
    @Query("from") from: string | undefined,
    @Query("to") to: string | undefined,
    @Query("companyId") companyId: string | undefined,
    @Req() req: AuthedRequest
  ) {
    return this.customers.statement(await this.company(req, companyId), id, date(from, "2000-01-01"), date(to, businessDateString()));
  }

  @Post("credit-customers/documents")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async addDocument(@Body() dto: CreditDocumentDto, @Req() req: AuthedRequest) {
    return this.customers.addDocument(
      await this.company(req, dto.companyId),
      {
        customerId: dto.customerId,
        kind: dto.kind,
        date: utcMidnight(dto.date),
        dueDate: dto.dueDate ? utcMidnight(dto.dueDate) : null,
        documentNumber: dto.documentNumber ?? null,
        branchId: dto.branchId ?? null,
        amount: dto.amount,
        withholdingAmount: dto.withholdingAmount ?? 0,
        withholdingRate: dto.withholdingRate ?? null,
        counterAccountId: dto.counterAccountId ?? null,
        costCenterId: dto.costCenterId ?? null,
        description: dto.description ?? null,
        allowOverLimit: dto.allowOverLimit ?? false,
      },
      req.user.id
    );
  }

  @Post("credit-customers/documents/:id/void")
  @RequirePermission(PERMISSION.ACCOUNTING_MANAGE)
  async voidDocument(@Param("id", ParseUUIDPipe) id: string, @Body() dto: VoidWithReasonDto, @Req() req: AuthedRequest) {
    await this.customers.voidDocument(await this.company(req, dto.companyId), id, dto.reason, req.user.id);
    return { ok: true };
  }
}
