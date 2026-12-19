import { CashDrawerPurchaseItemNotFoundError } from "../../domain/errors";
import type { InventoryItemRepositoryPort } from "../../../inventory/domain/ports/inventory-item-repository.port";

export type CashDrawerEntryItemInput = { description: string; inventoryItemId?: string | null; unit?: string | null; quantity: number; unitPrice: number };

// بنود مربوطة بأصناف مخزون: لازم تكون مواد خام موجودة، ووحدتها من الصنف نفسه
export async function resolveInventoryLines(
  inventoryItems: InventoryItemRepositoryPort,
  items: CashDrawerEntryItemInput[] | undefined
): Promise<CashDrawerEntryItemInput[]> {
  const resolved: CashDrawerEntryItemInput[] = [];
  for (const item of items ?? []) {
    if (!item.inventoryItemId) {
      resolved.push(item);
      continue;
    }
    const inventoryItem = await inventoryItems.findById(item.inventoryItemId);
    if (!inventoryItem || inventoryItem.itemType !== "raw") throw new CashDrawerPurchaseItemNotFoundError();
    resolved.push({ ...item, unit: inventoryItem.unit });
  }
  return resolved;
}
