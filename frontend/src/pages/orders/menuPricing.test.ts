import { describe, expect, it } from "vitest";
import { addonsForItem, cartLineTotal, itemPriceLabel, needsOptionPicker, sellableAddons, sellableVariants } from "./menuPricing";
import type { CartLine, MenuItem, MenuItemVariant } from "./posTypes";

function item(variants: MenuItemVariant[]): MenuItem {
  return { id: "i1", kind: "item", categoryId: null, name: "فطير", description: null, imageUrl: null, isBest: false, isActive: true, variants };
}

const SMALL: MenuItemVariant = { id: "v1", label: "صغير", price: 50, talabatPrice: 60 };
const LARGE_CACHED_BEFORE_TALABAT = { id: "v2", label: "كبير", price: 80 } as MenuItemVariant;

describe("sellableVariants", () => {
  it("sells every variant at its normal price on the regular menu", () => {
    expect(sellableVariants(item([SMALL, LARGE_CACHED_BEFORE_TALABAT]), "regular").map((v) => v.salePrice)).toEqual([50, 80]);
  });

  it("skips variants from a catalog cached before the Talabat price existed", () => {
    const variants = sellableVariants(item([SMALL, LARGE_CACHED_BEFORE_TALABAT]), "talabat");
    expect(variants.map((v) => [v.id, v.salePrice])).toEqual([["v1", 60]]);
  });
});

describe("needsOptionPicker", () => {
  it("skips the picker when only one variant is sellable on the Talabat menu", () => {
    expect(needsOptionPicker(item([SMALL, LARGE_CACHED_BEFORE_TALABAT]), "regular")).toBe(true);
    expect(needsOptionPicker(item([SMALL, LARGE_CACHED_BEFORE_TALABAT]), "talabat")).toBe(false);
  });
});

describe("itemPriceLabel", () => {
  it("shows the price of the chosen menu", () => {
    expect(itemPriceLabel(item([SMALL]), "regular")).toContain("50");
    expect(itemPriceLabel(item([SMALL]), "talabat")).toContain("60");
  });

  it("says when a cached item has no Talabat price yet", () => {
    expect(itemPriceLabel(item([LARGE_CACHED_BEFORE_TALABAT]), "talabat")).toBe("مالوش سعر طلبات");
  });
});

describe("sellableAddons", () => {
  const cheese: MenuItem = {
    id: "a1", kind: "addon", categoryId: null, name: "جبنة", description: null, imageUrl: null, isBest: false, isActive: true,
    variants: [{ id: "av1", label: "عادي", price: 15, talabatPrice: 20 }],
  };

  it("prices each active addon by the chosen menu", () => {
    expect(sellableAddons([cheese], "regular")).toEqual([{ menuItemId: "a1", variantId: "av1", name: "جبنة", salePrice: 15, categoryIds: [], sizeLabel: null }]);
    expect(sellableAddons([cheese], "talabat")[0].salePrice).toBe(20);
  });

  it("skips inactive addons", () => {
    expect(sellableAddons([{ ...cheese, isActive: false }], "regular")).toEqual([]);
  });
});

describe("cartLineTotal", () => {
  it("adds the addons of one unit to the unit price, then multiplies by the quantity", () => {
    const line: CartLine = {
      key: "l1", variantId: "v1", comboId: null, itemName: "فطير", variantLabel: "صغير", unitPrice: 50, quantity: 2,
      addons: [{ variantId: "av1", name: "جبنة", quantity: 2, unitPrice: 15 }, { variantId: "av2", name: "عسل", quantity: 1, unitPrice: 10 }],
      without: [],
    };
    expect(cartLineTotal(line)).toBe((50 + 30 + 10) * 2);
  });
});

describe("addonsForItem", () => {
  const base = { menuItemId: "x", variantId: "xv", name: "x", salePrice: 10 };
  const any = { ...base, menuItemId: "any", categoryIds: [], sizeLabel: null };
  const pizzaLarge = { ...base, menuItemId: "pl", categoryIds: ["pizza"], sizeLabel: "كبير" };
  const fries = { ...base, menuItemId: "f", categoryIds: ["fries"], sizeLabel: null };
  const all = [any, pizzaLarge, fries];
  const pizza = { categoryId: "pizza", variants: [{ id: "v1", label: "وسط", price: 1, talabatPrice: 1 }, { id: "v2", label: "كبير", price: 2, talabatPrice: 2 }] };

  it("keeps only addons for the item's category and chosen size", () => {
    expect(addonsForItem(all, pizza, "كبير").map((a) => a.menuItemId)).toEqual(["any", "pl"]);
    expect(addonsForItem(all, pizza, "وسط").map((a) => a.menuItemId)).toEqual(["any"]);
  });

  it("ignores the size rule for single-size items and returns all without an item", () => {
    expect(addonsForItem(all, { categoryId: "pizza", variants: [pizza.variants[0]] }, "وسط").map((a) => a.menuItemId)).toEqual(["any", "pl"]);
    expect(addonsForItem(all, undefined, undefined)).toHaveLength(3);
  });
});

describe("addon matching by name when the addon has no categories or size set", () => {
  const addon = (name: string) => ({ menuItemId: name, variantId: name, name, salePrice: 10, categoryIds: [], sizeLabel: null });
  const ADDONS = [
    addon("اضافة بسطرمة (بيتزا وسط)"),
    addon("اضافة بسطرمة (فطير كبير)"),
    addon("إضافة وش بيتزا (مخصوص) (كبير)"),
    addon("اضافة جبنة كيري (فطير M)"),
    addon("اضافة حشو للاطراف (Medium)"),
    addon("صوص زيادة"),
  ];
  const pizza = { categoryId: "c-pizza", name: "بيتزا بسطرمة", categoryName: "البيتزا", variants: [{ id: "m", label: "وسط", price: 150, talabatPrice: 0 }, { id: "l", label: "كبير", price: 220, talabatPrice: 0 }] };
  const pie = { categoryId: "c-pie", name: "مشكل جبن", categoryName: "الفطير الحادق", variants: [{ id: "m", label: "وسط", price: 100, talabatPrice: 0 }, { id: "l", label: "كبير", price: 150, talabatPrice: 0 }] };
  const names = (list: { name: string }[]) => list.map((a) => a.name);

  it("shows a medium pizza only medium and pizza add-ons", () => {
    expect(names(addonsForItem(ADDONS, pizza, "وسط"))).toEqual(["اضافة بسطرمة (بيتزا وسط)", "اضافة حشو للاطراف (Medium)", "صوص زيادة"]);
  });

  it("shows a large pizza only large pizza add-ons", () => {
    expect(names(addonsForItem(ADDONS, pizza, "كبير"))).toEqual(["إضافة وش بيتزا (مخصوص) (كبير)", "صوص زيادة"]);
  });

  it("matches M/L sizes for pies", () => {
    expect(names(addonsForItem(ADDONS, pie, "وسط"))).toEqual(["اضافة جبنة كيري (فطير M)", "اضافة حشو للاطراف (Medium)", "صوص زيادة"]);
  });
});

describe("sellableVariants order", () => {
  it("puts medium before large whatever the stored order", () => {
    const item = { variants: [{ id: "l", label: "كبير", price: 220, talabatPrice: 250 }, { id: "m", label: "وسط", price: 150, talabatPrice: 170 }] } as never;
    expect(sellableVariants(item, "regular").map((v) => v.label)).toEqual(["وسط", "كبير"]);
  });
});
