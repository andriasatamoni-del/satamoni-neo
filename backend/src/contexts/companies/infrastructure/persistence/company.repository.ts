import { Inject, Injectable } from "@nestjs/common";
import { asc, eq } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import type { Company } from "../../domain/company";
import type { CompanyDirectoryPort, CompanySettingsPatch } from "../../domain/ports/company-directory.port";
import { branches } from "../../../branches/infrastructure/persistence/branches.tables";
import { companies } from "./companies.tables";

@Injectable()
export class CompanyRepository implements CompanyDirectoryPort {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async list(): Promise<Company[]> {
    const rows = await this.db.select().from(companies).orderBy(asc(companies.created_at), asc(companies.code));
    return rows.map(toCompany);
  }

  async findById(id: string): Promise<Company | null> {
    const [row] = await this.db.select().from(companies).where(eq(companies.id, id)).limit(1);
    return row ? toCompany(row) : null;
  }

  async defaultCompanyId(): Promise<string> {
    const [row] = await this.db.select({ id: companies.id }).from(companies).where(eq(companies.is_default, true)).limit(1);
    if (!row) throw new Error("no default company is configured");
    return row.id;
  }

  async companyIdOfBranch(branchId: string): Promise<string | null> {
    const [row] = await this.db.select({ company_id: branches.company_id }).from(branches).where(eq(branches.id, branchId)).limit(1);
    return row?.company_id ?? null;
  }

  async update(id: string, patch: CompanySettingsPatch): Promise<Company | null> {
    const set: Partial<typeof companies.$inferInsert> = {};
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.nameEn !== undefined) set.name_en = patch.nameEn;
    if (patch.legalName !== undefined) set.legal_name = patch.legalName;
    if (patch.taxRegistrationNumber !== undefined) set.tax_registration_number = patch.taxRegistrationNumber;
    if (patch.commercialRegister !== undefined) set.commercial_register = patch.commercialRegister;
    if (patch.taxOffice !== undefined) set.tax_office = patch.taxOffice;
    if (patch.address !== undefined) set.address = patch.address;
    if (patch.phone !== undefined) set.phone = patch.phone;
    if (patch.vatRegistered !== undefined) set.vat_registered = patch.vatRegistered;
    if (patch.defaultIntercompanyMarkupPct !== undefined) set.default_intercompany_markup_pct = patch.defaultIntercompanyMarkupPct;
    if (Object.keys(set).length > 0) await this.db.update(companies).set(set).where(eq(companies.id, id));
    return this.findById(id);
  }
}

function toCompany(row: typeof companies.$inferSelect): Company {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    nameEn: row.name_en,
    legalName: row.legal_name,
    taxRegistrationNumber: row.tax_registration_number,
    commercialRegister: row.commercial_register,
    taxOffice: row.tax_office,
    address: row.address,
    phone: row.phone,
    vatRegistered: row.vat_registered,
    defaultIntercompanyMarkupPct: Number(row.default_intercompany_markup_pct),
    isDefault: row.is_default,
    isActive: row.is_active,
  };
}
