import "dotenv/config";
import { createScriptDb, closeScriptDb } from "../../src/shared/database/script-db";
import { assertLocalDevDatabase } from "./seed-dev";
import { UserRepository } from "../../src/contexts/identity-access/infrastructure/persistence/user.repository";
import { InventoryItemRepository } from "../../src/contexts/inventory/infrastructure/persistence/inventory-item.repository";
import { StockMovementRepository } from "../../src/contexts/inventory/infrastructure/persistence/stock-movement.repository";
import { StockMovement } from "../../src/contexts/inventory/domain/stock-movement.aggregate";

// رصيد تجريبي للمواد الخام في فرع الكاشير التجريبي، علشان نقدر نسجل أوردرات تجربة.
// بيكمّل رصيد كل مادة خام لحد TARGET (لو الرصيد أقل)، كحركة ADJUSTMENT. يتشغّل على قاعدة محلية بس.
const TARGET = Number(process.env.SEED_STOCK_QTY ?? 100);

async function main() {
  const url = process.env.DATABASE_URL;
  assertLocalDevDatabase(url);
  const db = createScriptDb(url!);
  try {
    const cashier = await new UserRepository(db).findByEmail("cashier@satamoni.dev");
    if (!cashier?.branchId) throw new Error("حساب الكاشير التجريبي مش موجود - شغّل pnpm seed:dev الأول");
    const branchId = cashier.branchId;

    const items = (await new InventoryItemRepository(db).list()).filter((i) => i.itemType === "raw" && !i.archivedAt);
    const movements = new StockMovementRepository(db);
    let topped = 0;
    for (const item of items) {
      const current = Number(await movements.getBalance(branchId, item.id));
      const delta = Math.round((TARGET - current) * 1000) / 1000;
      if (delta <= 0) continue;
      const movement = StockMovement.register({
        inventoryItemId: item.id,
        branchId,
        movementType: "ADJUSTMENT",
        quantityDelta: delta,
        reason: `رصيد تجريبي (${TARGET})`,
        referenceType: "dev_seed_stock",
        unitCost: item.unitCost ?? undefined,
      });
      await movements.recordMovement(movement, { allowNegativeBalance: true });
      topped++;
    }
    console.log(`✅ تم: ${topped} مادة خام اتكمّل رصيدها لـ ${TARGET} (من ${items.length} مادة خام) في فرع الكاشير التجريبي.`);
  } finally {
    await closeScriptDb(db);
  }
}

main().catch((err) => {
  console.error("❌ فشل:", err instanceof Error ? err.message : err);
  process.exit(1);
});
