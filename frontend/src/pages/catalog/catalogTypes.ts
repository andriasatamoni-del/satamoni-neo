import { ApiError } from "../../shared/api/client";

export interface MenuCategory {
  id: string;
  name: string;
  menuGroup: string;
  displayOrder: number;
  isActive: boolean;
  isArchived: boolean;
}

export type MenuItemKind = "item" | "addon";

export const MENU_ITEM_KIND_LABELS: Record<MenuItemKind, string> = { item: "صنف عادي", addon: "إضافة" };

export interface MenuItemVariant { id: string; label: string; price: number; talabatPrice: number; recipeId?: string | null; hasRecipe?: boolean; }

export interface MenuItem {
  id: string;
  kind: MenuItemKind;
  categoryId: string | null;
  name: string;
  description: string | null;
  imageUrl: string | null;
  isBest: boolean;
  isActive: boolean;
  awaitingRecipe?: boolean;
  hasRecipe?: boolean;
  addonCategoryIds?: string[];
  addonSizeLabel?: string | null;
  variants: MenuItemVariant[];
}

export interface ComboAddon { variantId: string; quantity: number; }
export interface ComboItem { variantId: string; quantity: number; addons?: ComboAddon[]; }

export const ROW_ACTION = "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50";

export interface Combo {
  id: string;
  name: string;
  price: number;
  isActive: boolean;
  imageUrl: string | null;
  description: string | null;
  onlineOnly: boolean;
  items: ComboItem[];
}

export interface PriceHistoryTarget { itemId: string; variantId: string; label: string; }

export const ADDON_VARIANT_LABEL = "عادي";

export function errorText(err: unknown): string {
  return err instanceof ApiError ? err.message : "حصل خطأ غير متوقع";
}
