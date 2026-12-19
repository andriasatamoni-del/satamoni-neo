import { Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { JwtAuthGuard } from "../../identity-access/api/guards/jwt-auth.guard";
import { PermissionsGuard } from "../../identity-access/api/guards/permissions.guard";
import { RequirePermission } from "../../identity-access/api/guards/require-permission.decorator";
import type { AuthenticatedUser } from "../../identity-access/api/types";
import { PERMISSION } from "../../identity-access/domain/permission";
import { requireCompanyWide } from "../../../shared/authorization/branch-scope";
import { CompanyScopeService } from "../application/company-scope.service";
import { COMPANY_DIRECTORY, type CompanyDirectoryPort } from "../domain/ports/company-directory.port";
import type { Company } from "../domain/company";
import { UpdateCompanyDto } from "./dto/update-company.dto";
import { Inject } from "@nestjs/common";

type AuthedRequest = Request & { user: AuthenticatedUser };

@Controller("companies")
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class CompaniesController {
  constructor(
    private readonly scope: CompanyScopeService,
    @Inject(COMPANY_DIRECTORY) private readonly companies: CompanyDirectoryPort
  ) {}

  @Get()
  async list(@Req() req: AuthedRequest) {
    const visible = await this.scope.visibleCompanies(req.user);
    return visible.map((c) => toPublicCompany(c, req.user.permissions.has(PERMISSION.COMPANIES_MANAGE)));
  }

  @Patch(":id")
  @RequirePermission(PERMISSION.COMPANIES_MANAGE)
  async update(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateCompanyDto, @Req() req: AuthedRequest) {
    requireCompanyWide(req.user);
    const updated = await this.companies.update(id, dto);
    if (!updated) throw new NotFoundException("الشركة دي مش موجودة");
    return toPublicCompany(updated, true);
  }
}

function toPublicCompany(company: Company, withSettings: boolean) {
  const base = { id: company.id, code: company.code, name: company.name, nameEn: company.nameEn, isDefault: company.isDefault, isActive: company.isActive };
  if (!withSettings) return base;
  return {
    ...base,
    legalName: company.legalName,
    taxRegistrationNumber: company.taxRegistrationNumber,
    commercialRegister: company.commercialRegister,
    taxOffice: company.taxOffice,
    address: company.address,
    phone: company.phone,
    vatRegistered: company.vatRegistered,
    defaultIntercompanyMarkupPct: company.defaultIntercompanyMarkupPct,
  };
}
