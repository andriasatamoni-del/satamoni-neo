import { describe, expect, it } from "vitest";
import {
  areaForAddress,
  buildCallCenterPayload,
  callCenterProblem,
  deliveryFeeOf,
  expectedDeliveryAt,
  planForAddress,
  repeatOrderLines,
  suggestedBranchId,
  type CallCenterCustomer,
  type DeliveryArea,
  type DeliveryPlan,
} from "./callCenterOrder";
import type { CartLine, MenuItem } from "../orders/posTypes";

const AREAS: DeliveryArea[] = [
  { id: "smouha", name: "سموحة", branchId: "ibrahimia", deliveryFee: 15, isActive: true },
  { id: "asafra", name: "العصافرة", branchId: "asafra-branch", deliveryFee: 10, isActive: true },
  { id: "closed", name: "أبو قير", branchId: "asafra-branch", deliveryFee: 30, isActive: false },
];
const BRANCHES = ["ibrahimia", "asafra-branch", "moharram-bek"];
const PLAN: DeliveryPlan = { branchId: "", areaId: "", feeOverride: "", notes: "", expectedMinutes: "" };

const customer: CallCenterCustomer = {
  id: "c1",
  name: "منى",
  isBlocked: false,
  blockReason: null,
  notes: null,
  phones: [{ id: "p1", phone: "01001234567", label: null, isPrimary: true }],
  addresses: [{ id: "a1", label: null, addressDetails: "سموحة - شارع فوزي معاذ", area: " سموحة ", distinguishingMark: null, isDefault: true }],
};

const line: CartLine = { key: "l1", variantId: "v1", comboId: null, itemName: "فطير", variantLabel: "وسط", unitPrice: 80, quantity: 2, addons: [], without: [] };

describe("area → branch routing", () => {
  it("matches the address area to an active delivery area, ignoring spacing and case", () => {
    expect(areaForAddress(AREAS, customer.addresses[0])?.id).toBe("smouha");
    expect(areaForAddress(AREAS, { ...customer.addresses[0], area: "أبو  قير" })).toBeNull();
    expect(areaForAddress(AREAS, { ...customer.addresses[0], area: null })).toBeNull();
  });

  it("suggests the area's branch only when the agent can pick it", () => {
    expect(suggestedBranchId(AREAS[0], BRANCHES)).toBe("ibrahimia");
    expect(suggestedBranchId(AREAS[0], ["moharram-bek"])).toBe("");
    expect(suggestedBranchId(null, BRANCHES)).toBe("");
  });

  it("routes a new address to its branch but keeps the agent's branch when the area is unknown", () => {
    const routed = planForAddress(AREAS, BRANCHES, customer.addresses[0], { ...PLAN, feeOverride: "5" });
    expect(routed).toMatchObject({ areaId: "smouha", branchId: "ibrahimia", feeOverride: "" });

    const unknown = planForAddress(AREAS, BRANCHES, { ...customer.addresses[0], area: "كفر عبده" }, { ...PLAN, branchId: "moharram-bek" });
    expect(unknown).toMatchObject({ areaId: "", branchId: "moharram-bek" });
  });
});

describe("delivery fee", () => {
  it("takes the area's fee unless an allowed agent overrides it", () => {
    const plan = { ...PLAN, areaId: "smouha", feeOverride: "0" };
    expect(deliveryFeeOf(AREAS, plan, true)).toBe(0);
    expect(deliveryFeeOf(AREAS, plan, false)).toBe(15);
    expect(deliveryFeeOf(AREAS, { ...plan, feeOverride: "" }, true)).toBe(15);
    expect(deliveryFeeOf(AREAS, PLAN, false)).toBe(0);
  });
});

describe("call center payload", () => {
  const now = new Date("2026-12-01T18:00:00Z");

  it("is a delivery order tagged callcenter for the chosen branch, sending the fee only when overridden", () => {
    const plan = { ...PLAN, branchId: "ibrahimia", areaId: "smouha", notes: " الجرس بايظ ", expectedMinutes: "45" };
    const payload = buildCallCenterPayload({ customer, customerPhone: "01001234567", addressId: "a1", plan, canOverrideFee: false, lines: [line], now });
    expect(payload).toMatchObject({
      branchId: "ibrahimia",
      orderType: "delivery",
      source: "callcenter",
      customerId: "c1",
      customerAddressId: "a1",
      deliveryAreaId: "smouha",
      deliveryFee: undefined,
      customerNotes: "الجرس بايظ",
      expectedDeliveryAt: "2026-12-01T18:45:00.000Z",
      items: [{ variantId: "v1", quantity: 2 }],
    });

    const overridden = buildCallCenterPayload({ customer, customerPhone: "", addressId: "a1", plan: { ...plan, feeOverride: "5" }, canOverrideFee: true, lines: [line], now });
    expect(overridden.deliveryFee).toBe(5);
  });

  it("leaves the expected time out when none is chosen", () => {
    expect(expectedDeliveryAt("", new Date())).toBeUndefined();
  });

  it("explains what is missing before the order can be sent", () => {
    expect(callCenterProblem({ customer: null, addressId: "", branchId: "", lines: [] })).toContain("رقم التليفون");
    expect(callCenterProblem({ customer: { ...customer, isBlocked: true }, addressId: "a1", branchId: "x", lines: [line] })).toBe("العميل ده محظور");
    expect(callCenterProblem({ customer, addressId: "", branchId: "x", lines: [line] })).toBe("اختار عنوان التوصيل");
    expect(callCenterProblem({ customer, addressId: "a1", branchId: "", lines: [line] })).toBe("اختار الفرع اللي هيوصّل الطلب");
    expect(callCenterProblem({ customer, addressId: "a1", branchId: "x", lines: [] })).toBe("السلة فاضية");
    expect(callCenterProblem({ customer, addressId: "a1", branchId: "x", lines: [line] })).toBeNull();
  });
});

describe("repeat order", () => {
  const items: MenuItem[] = [
    { id: "i1", kind: "item", categoryId: "c", name: "فطير جبنة", description: null, imageUrl: null, isBest: false, isActive: true, variants: [{ id: "v1", label: "وسط", price: 90, talabatPrice: 100 }] },
  ];
  const addons: MenuItem[] = [
    { id: "a1", kind: "addon", categoryId: null, name: "عسل", description: null, imageUrl: null, isBest: false, isActive: true, variants: [{ id: "av1", label: "", price: 10, talabatPrice: 12 }] },
  ];

  it("rebuilds the lines at today's prices with per-unit addons and skips what left the menu", () => {
    const order = {
      items: [
        { id: "o1", menuItemId: "i1", variantId: "v1", comboId: null, quantity: 2, unitPrice: 80, lineTotal: 160, addons: [{ id: "x", menuItemId: "a1", variantId: "av1", quantity: 2, unitPrice: 8, lineTotal: 16 }], withoutIngredients: [{ inventoryItemId: "onion", name: "بصل" }] },
        { id: "o2", menuItemId: "gone", variantId: "gone-v", comboId: null, quantity: 1, unitPrice: 50, lineTotal: 50, addons: [] },
        { id: "o3", menuItemId: null, variantId: null, comboId: "k1", quantity: 1, unitPrice: 150, lineTotal: 150, addons: [] },
      ],
    };
    const { lines, skipped } = repeatOrderLines(order, { items, addons, combos: [{ id: "k1", name: "عرض العيلة", price: 140, isActive: true, items: [] }] });
    expect(skipped).toBe(1);
    expect(lines).toEqual([
      { variantId: "v1", comboId: null, itemName: "فطير جبنة", variantLabel: "وسط", unitPrice: 90, quantity: 2, addons: [{ variantId: "av1", name: "عسل", quantity: 1, unitPrice: 10 }], without: [{ inventoryItemId: "onion", name: "بصل" }] },
      { variantId: null, comboId: "k1", itemName: "عرض العيلة", variantLabel: "", unitPrice: 140, quantity: 1, addons: [], without: [] },
    ]);
  });
});
