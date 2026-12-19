export interface Branch { id: string; name: string; }
export type MenuGroup = "regular" | "fasting";
export interface MenuCategory { id: string; name: string; displayOrder: number; menuGroup: MenuGroup; isActive: boolean; }
export type PriceMenu = "regular" | "talabat";
export interface MenuItemVariant { id: string; label: string; price: number; talabatPrice: number; }
export type MenuItemKind = "item" | "addon";
export interface MenuItem {
  id: string;
  kind: MenuItemKind;
  categoryId: string | null;
  name: string;
  description: string | null;
  imageUrl: string | null;
  isBest: boolean;
  isActive: boolean;
  addonCategoryIds?: string[];
  addonSizeLabel?: string | null;
  variants: MenuItemVariant[];
}
export interface ComboItem { variantId: string; quantity: number; }
export interface Combo { id: string; name: string; price: number; isActive: boolean; onlineOnly?: boolean; items: ComboItem[]; }
export interface CatalogLayout { combosPosition: number; }
export interface PaymentMethod { id: string; name: string; }

export interface OrderLineAddon {
  id: string;
  menuItemId: string | null;
  variantId: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}
export interface OrderLine {
  id: string;
  menuItemId: string | null;
  variantId: string | null;
  comboId: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  addons: OrderLineAddon[];
  withoutIngredients?: RemovableIngredient[];
}
export interface Order {
  id: string;
  branchId: string;
  orderType: string;
  tableNumber: string | null;
  customerName: string | null;
  customerPhone: string | null;
  items: OrderLine[];
  subtotal: number;
  discount: number;
  total: number;
  status: string;
  kitchenStatus: string;
  paymentMethodId: string | null;
  source?: string;
  createdBy?: string | null;
  createdAt?: string;
  customerNotes?: string | null;
  addressDetails?: string | null;
  customerId?: string | null;
  deliveryFee?: number;
  deliveryAreaId?: string | null;
  expectedDeliveryAt?: string | null;
  orderNumber?: number | null;
  editedFromOrderId?: string | null;
  cancellationReason?: string | null;
}

export interface RemovableIngredient { inventoryItemId: string; name: string; }
export interface VariantRemovableIngredients { variantId: string; ingredients: RemovableIngredient[]; }
export interface CartLineAddon { variantId: string; name: string; quantity: number; unitPrice: number; }
export interface CartLine {
  key: string;
  variantId: string | null;
  comboId: string | null;
  itemName: string;
  variantLabel: string;
  unitPrice: number;
  quantity: number;
  addons: CartLineAddon[];
  without: RemovableIngredient[];
}
