import { Module } from "@nestjs/common";
import { IdentityAccessModule } from "../identity-access/identity-access.module";
import { COMPANY_DIRECTORY } from "./domain/ports/company-directory.port";
import { CompanyRepository } from "./infrastructure/persistence/company.repository";
import { CompanyScopeService } from "./application/company-scope.service";
import { CompaniesController } from "./api/companies.controller";

@Module({
  imports: [IdentityAccessModule],
  controllers: [CompaniesController],
  providers: [{ provide: COMPANY_DIRECTORY, useClass: CompanyRepository }, CompanyScopeService],
  exports: [COMPANY_DIRECTORY, CompanyScopeService],
})
export class CompaniesModule {}
