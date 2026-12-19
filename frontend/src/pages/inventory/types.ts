export const ITEM_TYPES = [
  { value: "raw", label: "خام" },
  { value: "manufactured", label: "مصنّع" },
] as const;

export const UNITS = ["كيلو", "جرام", "لتر", "مللي", "قطعة", "علبة", "كيس", "كرتونة"] as const;

export type ItemType = (typeof ITEM_TYPES)[number]["value"];

export function itemTypeLabel(type: string): string {
  return ITEM_TYPES.find((t) => t.value === type)?.label ?? type;
}

export interface InventoryItem {
  id: string;
  name: string;
  unit: string;
  unitCost: number | null;
  itemType: ItemType;
  negativeStockPolicy: "STRICT" | "ALLOW_WITH_APPROVAL";
}

export interface BranchStockRow {
  inventoryItemId: string;
  name: string;
  unit: string;
  itemType: ItemType;
  quantity: number;
}

export interface Branch {
  id: string;
  name: string;
}

export function formatQuantity(n: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(n);
}

export function errorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "حصل خطأ غير متوقع";
}

export type OpeningBalanceStatus = "DRAFT" | "POSTED" | "REVERSED";

export interface OpeningBalanceLine {
  inventoryItemId: string;
  quantity: number;
  unitCost: number;
  totalValue: number;
}

export interface OpeningBalanceDocument {
  id: string;
  branchId: string;
  balanceDate: string;
  status: OpeningBalanceStatus;
  notes: string | null;
  totalValue: number;
  lines: OpeningBalanceLine[];
}

export interface OpeningBalanceSummary {
  id: string;
  branchId: string;
  balanceDate: string;
  status: OpeningBalanceStatus;
  notes: string | null;
  totalValue: number;
  lineCount: number;
  createdAt: string;
  postedAt: string | null;
  reversedAt: string | null;
  reversalReason: string | null;
}

export interface PostedOpeningBalanceItem {
  inventoryItemId: string;
  openingBalanceId: string;
  quantity: number;
  unitCost: number;
}

export interface OpeningBalancePreview {
  totalRows: number;
  skippedRows: number;
  totalValue: number;
  lines: { row: number; inventoryItemId: string; itemName: string; unit: string; quantity: number; unitCost: number; totalValue: number; matchedBy: "code" | "name"; costFromItem: boolean }[];
  unmatched: { row: number; code: string | null; name: string | null; quantity: number | null; unitCost: number | null; reason: string }[];
}

export function formatMoney(n: number): string {
  return new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
}
