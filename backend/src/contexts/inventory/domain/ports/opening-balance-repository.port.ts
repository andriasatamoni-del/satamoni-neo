import type { OpeningBalance, OpeningBalanceStatus } from "../opening-balance.aggregate";
import type { PageRequest } from "../../../../shared/http/list-query.dto";

export interface OpeningBalanceListFilter {
  branchId?: string;
  status?: OpeningBalanceStatus;
}

export interface OpeningBalanceSummary {
  id: string;
  branchId: string;
  balanceDate: Date;
  status: OpeningBalanceStatus;
  notes: string | null;
  totalValue: number;
  lineCount: number;
  createdBy: string | null;
  createdAt: Date;
  postedAt: Date | null;
  reversedAt: Date | null;
  reversalReason: string | null;
}

export interface EffectiveOpeningBalanceItem {
  inventoryItemId: string;
  openingBalanceId: string;
  quantity: number;
  unitCost: number;
  balanceDate: Date;
}

export interface OpeningBalanceRepositoryPort {
  save(document: OpeningBalance): Promise<void>;
  delete(id: string): Promise<void>;
  findById(id: string): Promise<OpeningBalance | null>;
  list(filter: OpeningBalanceListFilter, page?: PageRequest): Promise<{ rows: OpeningBalanceSummary[]; total: number }>;
  listEffectiveItems(branchId: string, inventoryItemIds?: string[]): Promise<EffectiveOpeningBalanceItem[]>;
}

export const OPENING_BALANCE_REPOSITORY = Symbol("OPENING_BALANCE_REPOSITORY");
