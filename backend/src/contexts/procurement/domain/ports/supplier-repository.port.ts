import type { Supplier } from "../supplier.aggregate";

export interface SupplierRepositoryPort {
  save(supplier: Supplier): Promise<void>;
  findById(id: string): Promise<Supplier | null>;
  findByLegacySupplierId(legacyId: number): Promise<Supplier | null>;
  existsByName(companyId: string, name: string): Promise<boolean>;
  list(companyId?: string | null): Promise<Supplier[]>;
}

export const SUPPLIER_REPOSITORY = Symbol("SUPPLIER_REPOSITORY");
