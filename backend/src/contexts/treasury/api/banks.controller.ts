import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseFilters, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import type { AuthenticatedUser } from "../../identity-access/api/types";
import { CompanyScopeService } from "../../companies/application/company-scope.service";
import { RegisterBankHandler } from "../application/commands/register-bank.handler";
import { UpdateBankHandler } from "../application/commands/update-bank.handler";
import { RegisterBankAccountHandler } from "../application/commands/register-bank-account.handler";
import { UpdateBankAccountHandler } from "../application/commands/update-bank-account.handler";
import { ListBanksHandler } from "../application/queries/list-banks.handler";
import { ListBankAccountsHandler } from "../application/queries/list-bank-accounts.handler";
import { RegisterBankDto } from "./dto/register-bank.dto";
import { UpdateBankDto } from "./dto/update-bank.dto";
import { RegisterBankAccountDto } from "./dto/register-bank-account.dto";
import { UpdateBankAccountDto } from "./dto/update-bank-account.dto";
import { JwtAuthGuard } from "../../identity-access/api/guards/jwt-auth.guard";
import { PermissionsGuard } from "../../identity-access/api/guards/permissions.guard";
import { RequirePermission } from "../../identity-access/api/guards/require-permission.decorator";
import { TreasuryDomainErrorFilter } from "./filters/domain-error.filter";
import type { Bank } from "../domain/bank.aggregate";
import { PERMISSION } from "../../identity-access/domain/permission";
import { ListQueryDto, listResponse, pageOfRows, pageRequestOf } from "../../../shared/http/list-query.dto";

@Controller("banks")
@UseGuards(JwtAuthGuard, PermissionsGuard)
@UseFilters(TreasuryDomainErrorFilter)
export class BanksController {
  constructor(
    private readonly registerBank: RegisterBankHandler,
    private readonly updateBank: UpdateBankHandler,
    private readonly registerBankAccount: RegisterBankAccountHandler,
    private readonly updateBankAccount: UpdateBankAccountHandler,
    private readonly listBanks: ListBanksHandler,
    private readonly listBankAccounts: ListBankAccountsHandler,
    private readonly companyScope: CompanyScopeService
  ) {}

  @Get()
  @RequirePermission(PERMISSION.BANKS_VIEW)
  async list(@Query() query: ListQueryDto) {
    const page = pageRequestOf(query);
    const { rows, total } = await this.listBanks.execute(page);
    return listResponse(rows.map(toPublicBank), total, page);
  }

  @Post()
  @RequirePermission(PERMISSION.BANKS_MANAGE)
  async create(@Body() dto: RegisterBankDto) {
    return toPublicBank(await this.registerBank.execute(dto));
  }

  @Patch(":id")
  @RequirePermission(PERMISSION.BANKS_MANAGE)
  async update(@Param("id") id: string, @Body() dto: UpdateBankDto) {
    return toPublicBank(await this.updateBank.execute({ bankId: id, ...dto }));
  }

  @Get("accounts")
  @RequirePermission(PERMISSION.BANKS_VIEW)
  async accounts(@Query() query: ListQueryDto, @Query("companyId") companyId: string | undefined, @Req() req: Request & { user: AuthenticatedUser }) {
    const page = pageRequestOf(query);
    const company = await this.companyScope.filterFor(req.user, companyId);
    const rows = await this.listBankAccounts.execute(company ? { companyId: company } : undefined);
    return listResponse(pageOfRows(rows, page), rows.length, page);
  }

  @Post("accounts")
  @RequirePermission(PERMISSION.BANKS_MANAGE)
  async createAccount(@Body() dto: RegisterBankAccountDto, @Req() req: Request & { user: AuthenticatedUser }) {
    const companyId = dto.branchId ? null : await this.companyScope.requireOne(req.user, dto.companyId);
    const bankAccount = await this.registerBankAccount.execute({ ...dto, companyId });
    return { id: bankAccount.id, bankId: bankAccount.bankId, treasuryId: bankAccount.treasuryId };
  }

  @Patch("accounts/:id")
  @RequirePermission(PERMISSION.BANKS_MANAGE)
  async updateAccount(@Param("id") id: string, @Body() dto: UpdateBankAccountDto) {
    const bankAccount = await this.updateBankAccount.execute({ bankAccountId: id, ...dto });
    return {
      id: bankAccount.id, bankId: bankAccount.bankId, treasuryId: bankAccount.treasuryId,
      accountNumber: bankAccount.accountNumber, iban: bankAccount.iban,
      bankBranchName: bankAccount.bankBranchName, notes: bankAccount.notes, isActive: bankAccount.isActive,
    };
  }
}

function toPublicBank(bank: Bank) {
  return { id: bank.id, name: bank.name, isActive: bank.isActive };
}
