import request from "supertest";
import { and, eq } from "drizzle-orm";
import { menuItemVariants } from "../../../src/contexts/catalog/infrastructure/persistence/catalog.tables";
import { orders } from "../../../src/contexts/orders/infrastructure/persistence/orders.tables";
import { accounts, journalEntries, journalEntryLines } from "../../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { auth, bootstrap, ledgerImbalance, teardown, type World } from "../phase31/harness";
import { linkVariantRecipe, markReadyForSale } from "../helpers/menu";

jest.setTimeout(60000);

describe("Order money: line totals, discount and the sale journal (strict accounting)", () => {
  let world: World;
  let piastreVariantId: string;
  let addonVariantId: string;

  beforeAll(async () => {
    world = await bootstrap("ordermoney");
    const { MenuItemRepository } = await import("../../../src/contexts/catalog/infrastructure/persistence/menu-item.repository");
    const { MenuItem } = await import("../../../src/contexts/catalog/domain/menu-item.aggregate");
    const [{ recipe_id: recipeId }] = await world.db
      .select({ recipe_id: menuItemVariants.recipe_id })
      .from(menuItemVariants)
      .where(eq(menuItemVariants.id, world.variantId));

    const repo = new MenuItemRepository(world.db);
    const item = MenuItem.register({ name: "صنف بقروش-جست" });
    piastreVariantId = item.addVariant({ label: "عادي", price: 10.1, talabatPrice: 12.35 }).id;
    await repo.save(item);
    const addon = MenuItem.register({ name: "إضافة بقروش-جست", kind: "addon" });
    addonVariantId = addon.addVariant({ label: "عادي", price: 2.2, talabatPrice: 2.2 }).id;
    await repo.save(addon);
    await linkVariantRecipe(world.db, piastreVariantId, recipeId!);
    await linkVariantRecipe(world.db, addonVariantId, recipeId!);
    await markReadyForSale(world.db, [item.id, addon.id]);
  });

  afterAll(async () => {
    await teardown(world);
  });

  function placeOrder(body: Record<string, unknown>) {
    return request(world.http())
      .post("/orders")
      .set(auth(world.tokens.cashierA))
      .send({ branchId: world.branchA, orderType: "takeaway", paymentMethodId: world.cashMethodId, ...body });
  }

  async function saleLines(orderId: string) {
    const rows = await world.db
      .select({ code: accounts.code, debit: journalEntryLines.debit, credit: journalEntryLines.credit })
      .from(journalEntryLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journal_entry_id))
      .innerJoin(accounts, eq(accounts.id, journalEntryLines.account_id))
      .where(and(eq(journalEntries.source_type, "order_sale"), eq(journalEntries.source_id, orderId)));
    return rows.map((row) => ({ code: row.code, debit: Number(row.debit), credit: Number(row.credit) })).sort((a, b) => a.code.localeCompare(b.code));
  }

  async function storedTotals(orderId: string) {
    const [row] = await world.db.select({ subtotal: orders.subtotal, discount: orders.discount, total: orders.total }).from(orders).where(eq(orders.id, orderId));
    return { subtotal: String(row.subtotal), discount: String(row.discount), total: String(row.total) };
  }

  test("piastre prices add up to exact line totals, order totals and journal amounts", async () => {
    const res = await placeOrder({ items: [{ variantId: piastreVariantId, quantity: 3, addons: [{ variantId: addonVariantId, quantity: 1 }] }] });
    expect(res.status).toBe(201);
    const lineTotals = res.body.items.flatMap((line: { lineTotal: number; addons?: { lineTotal: number }[] }) => [line.lineTotal, ...(line.addons ?? []).map((a) => a.lineTotal)]);
    expect(lineTotals).toEqual(expect.arrayContaining([30.3, 6.6]));
    expect(res.body.subtotal).toBe(36.9);
    expect(res.body.total).toBe(36.9);
    expect(await storedTotals(res.body.id)).toEqual({ subtotal: "36.9", discount: "0", total: "36.9" });
    expect(await saleLines(res.body.id)).toEqual([
      { code: "1100", debit: 36.9, credit: 0 },
      { code: "4.1.2", debit: 0, credit: 36.9 },
    ]);
    expect(await ledgerImbalance(world)).toBe(0);
  });

  test("a discount lowers the total and the posted sale", async () => {
    const res = await placeOrder({ items: [{ variantId: piastreVariantId, quantity: 3 }], discount: 0.3 });
    expect(res.status).toBe(201);
    expect(res.body.subtotal).toBe(30.3);
    expect(res.body.discount).toBe(0.3);
    expect(res.body.total).toBe(30);
    expect(await saleLines(res.body.id)).toEqual([
      { code: "1100", debit: 30, credit: 0 },
      { code: "4.1.2", debit: 0, credit: 30.3 },
      { code: "4.3.1", debit: 0.3, credit: 0 },
    ]);
  });

  test("a discount above the subtotal is capped and posts no sale", async () => {
    const res = await placeOrder({ items: [{ variantId: world.variantId, quantity: 1 }], discount: 500 });
    expect(res.status).toBe(201);
    expect(res.body.discount).toBe(100);
    expect(res.body.total).toBe(0);
    expect(await saleLines(res.body.id)).toEqual([]);
    expect(await ledgerImbalance(world)).toBe(0);
  });

  test("a negative discount is ignored instead of raising the total", async () => {
    const res = await placeOrder({ items: [{ variantId: world.variantId, quantity: 1 }], discount: -50 });
    expect([201, 400]).toContain(res.status);
    if (res.status === 201) {
      expect(res.body.discount).toBe(0);
      expect(res.body.total).toBe(100);
    }
  });
});
