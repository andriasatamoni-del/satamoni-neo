import type { Company } from "../company";

export interface CompanySettingsPatch {
  name?: string;
  nameEn?: string | null;
  legalName?: string | null;
  taxRegistrationNumber?: string | null;
  commercialRegister?: string | null;
  taxOffice?: string | null;
  address?: string | null;
  phone?: string | null;
  vatRegistered?: boolean;
  defaultIntercompanyMarkupPct?: number;
}

export interface CompanyDirectoryPort {
  list(): Promise<Company[]>;
  findById(id: string): Promise<Company | null>;
  defaultCompanyId(): Promise<string>;
  companyIdOfBranch(branchId: string): Promise<string | null>;
  update(id: string, patch: CompanySettingsPatch): Promise<Company | null>;
}

export const COMPANY_DIRECTORY = Symbol("COMPANY_DIRECTORY");
