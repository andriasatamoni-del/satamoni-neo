import type { InventoryItemRepositoryPort } from "../../domain/ports/inventory-item-repository.port";
import type { InventoryItem } from "../../domain/inventory-item.aggregate";
import { InventoryItemNotFoundError, OpeningBalanceInactiveItemError } from "../../domain/errors";

export async function loadActiveItems(items: InventoryItemRepositoryPort, inventoryItemIds: readonly string[]): Promise<Map<string, InventoryItem>> {
  const found = new Map<string, InventoryItem>();
  for (const id of inventoryItemIds) {
    const item = await items.findById(id);
    if (!item) throw new InventoryItemNotFoundError();
    if (item.archivedAt) throw new OpeningBalanceInactiveItemError(item.name);
    found.set(id, item);
  }
  return found;
}
