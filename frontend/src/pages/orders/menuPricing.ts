import { formatPrice } from "./posLabels";
import type { CartLine, MenuItem, MenuItemVariant, PriceMenu } from "./posTypes";

export interface SellableVariant extends MenuItemVariant { salePrice: number; }

export interface SellableAddon {
  menuItemId: string;
  variantId: string;
  name: string;
  salePrice: number;
  categoryIds?: string[];
  sizeLabel?: string | null;
}

type SizeClass = "S" | "M" | "L";

// الحجم من الاسم: "وسط" / M / Medium، "كبير" / L / Large، "صغير" / S / Small
export function sizeClassOf(text: string | null | undefined): SizeClass | null {
  if (!text) return null;
  if (/وسط|متوسط|ميديم|\bM\b|\bmedium\b/i.test(text)) return "M";
  if (/كبير|لارج|\bL\b|\blarge\b/i.test(text)) return "L";
  if (/صغير|سمول|\bS\b|\bsmall\b/i.test(text)) return "S";
  return null;
}

// نوع الصنف اللي الإضافة مكتوب إنها ليه، زي "اضافة بسطرمة (فطير كبير)"
const PRODUCT_KINDS = ["بيتزا", "فطير", "كريب", "برجر", "مكرونة"];
function productKindsIn(text: string): string[] {
  return PRODUCT_KINDS.filter((kind) => text.includes(kind));
}

export type AddonTarget = Pick<MenuItem, "categoryId" | "variants"> & { name?: string; categoryName?: string | null };

// الإضافات اللي تنفع مع الصنف ده والحجم ده: قسم الصنف من أقسام الإضافة (أو الإضافة لكل الأقسام)،
// وحجمها نفس الحجم المختار (أو لكل الأحجام، أو الصنف ليه حجم واحد بس).
// لو الإضافة ملهاش أقسام أو حجم متسجلين، بنستنتجهم من اسمها: "(بيتزا وسط)" تظهر مع البيتزا الوسط بس.
export function addonsForItem(addons: SellableAddon[], item: AddonTarget | undefined, variantLabel: string | undefined): SellableAddon[] {
  if (!item) return addons;
  const multiSize = item.variants.length > 1;
  const chosenSize = sizeClassOf(variantLabel);
  const itemText = `${item.name ?? ""} ${item.categoryName ?? ""}`;
  return addons.filter((addon) => {
    const categories = addon.categoryIds ?? [];
    if (categories.length > 0) {
      if (!item.categoryId || !categories.includes(item.categoryId)) return false;
    } else {
      const kinds = productKindsIn(addon.name);
      if (kinds.length > 0 && !kinds.some((kind) => itemText.includes(kind))) return false;
    }
    if (!multiSize) return true;
    if (addon.sizeLabel) return addon.sizeLabel === variantLabel;
    const addonSize = sizeClassOf(addon.name);
    return !addonSize || !chosenSize || addonSize === chosenSize;
  });
}

const SIZE_ORDER: Record<SizeClass, number> = { S: 0, M: 1, L: 2 };

// الأحجام من الصغير للكبير (وسط قبل كبير)، ولو الحجم مش معروف من اسمه بالسعر
export function sortVariantsBySize<T extends { label: string; salePrice: number }>(variants: T[]): T[] {
  return [...variants].sort((a, b) => {
    const sa = sizeClassOf(a.label);
    const sb = sizeClassOf(b.label);
    if (sa && sb && sa !== sb) return SIZE_ORDER[sa] - SIZE_ORDER[sb];
    return a.salePrice - b.salePrice;
  });
}

export function sellableVariants(item: MenuItem, priceMenu: PriceMenu): SellableVariant[] {
  return sortVariantsBySize(
    item.variants.flatMap((variant) => {
      const salePrice = priceMenu === "talabat" ? variant.talabatPrice ?? null : variant.price;
      return salePrice === null ? [] : [{ ...variant, salePrice }];
    })
  );
}

export function sellableAddons(addons: MenuItem[], priceMenu: PriceMenu): SellableAddon[] {
  return addons.flatMap((addon) => {
    if (!addon.isActive) return [];
    const [variant] = sellableVariants(addon, priceMenu);
    return variant
      ? [{ menuItemId: addon.id, variantId: variant.id, name: addon.name, salePrice: variant.salePrice, categoryIds: addon.addonCategoryIds ?? [], sizeLabel: addon.addonSizeLabel ?? null }]
      : [];
  });
}

export function needsOptionPicker(item: MenuItem, priceMenu: PriceMenu): boolean {
  return sellableVariants(item, priceMenu).length > 1;
}

export function addonsPerUnit(line: CartLine): number {
  return line.addons.reduce((sum, a) => sum + a.quantity * a.unitPrice, 0);
}

export function cartLineTotal(line: CartLine): number {
  return (line.unitPrice + addonsPerUnit(line)) * line.quantity;
}

export function itemPriceLabel(item: MenuItem, priceMenu: PriceMenu): string {
  const variants = sellableVariants(item, priceMenu);
  if (variants.length === 0) return priceMenu === "talabat" ? "مالوش سعر طلبات" : "-ج";
  const minPrice = Math.min(...variants.map((v) => v.salePrice));
  return variants.length > 1 ? `من ${formatPrice(minPrice)}` : formatPrice(minPrice);
}
