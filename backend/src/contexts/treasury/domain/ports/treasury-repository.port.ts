import type { Treasury } from "../treasury.aggregate";

export interface TreasuryRepositoryPort {
  save(treasury: Treasury): Promise<void>;
  findById(id: string): Promise<Treasury | null>;
  list(filter?: { branchId?: string; companyId?: string }): Promise<Treasury[]>;
}

export const TREASURY_REPOSITORY = Symbol("TREASURY_REPOSITORY");
