import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { isUUID } from "class-validator";
import { branchScopeOf } from "../../../shared/authorization/branch-scope";
import type { AuthenticatedUser } from "../../identity-access/api/types";
import type { Company } from "../domain/company";
import { COMPANY_DIRECTORY, type CompanyDirectoryPort } from "../domain/ports/company-directory.port";

export type CompanyScope = { kind: "all" } | { kind: "company"; companyId: string };

type ScopeUser = Pick<AuthenticatedUser, "roleScopes" | "branchId">;

@Injectable()
export class CompanyScopeService {
  constructor(@Inject(COMPANY_DIRECTORY) private readonly companies: CompanyDirectoryPort) {}

  async scopeOf(user: ScopeUser): Promise<CompanyScope> {
    const branchScope = branchScopeOf(user);
    if (branchScope.kind === "all") return { kind: "all" };
    if (branchScope.kind === "branch") {
      const companyId = await this.companies.companyIdOfBranch(branchScope.branchId);
      if (companyId) return { kind: "company", companyId };
    }
    throw new ForbiddenException("المستخدم ده مش مربوط بشركة");
  }

  async visibleCompanies(user: ScopeUser): Promise<Company[]> {
    const scope = await this.scopeOf(user);
    const all = await this.companies.list();
    return scope.kind === "all" ? all : all.filter((c) => c.id === scope.companyId);
  }

  async filterFor(user: ScopeUser, requested?: string | null): Promise<string | null> {
    if (requested && !isUUID(requested)) throw new BadRequestException("companyId غير صحيح");
    const scope = await this.scopeOf(user);
    if (scope.kind === "company") {
      if (requested && requested !== scope.companyId) throw new ForbiddenException("معندكش صلاحية على بيانات الشركة دي");
      return scope.companyId;
    }
    if (!requested) return null;
    if (!(await this.companies.findById(requested))) throw new NotFoundException("الشركة دي مش موجودة");
    return requested;
  }

  async requireOne(user: ScopeUser, requested?: string | null): Promise<string> {
    const companyId = await this.filterFor(user, requested);
    return companyId ?? (await this.companies.defaultCompanyId());
  }

  async assertCanAccess(user: ScopeUser, companyId: string): Promise<void> {
    const scope = await this.scopeOf(user);
    if (scope.kind === "company" && scope.companyId !== companyId) throw new NotFoundException("مش موجود");
  }
}
