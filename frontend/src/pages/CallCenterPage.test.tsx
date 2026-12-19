import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { CallCenterPage } from "./CallCenterPage";
import { renderWithAuth } from "../test/render";
import { apiMock } from "../test/apiMock";
import { SEEDED_ROLE_PERMISSIONS, seededUser } from "../test/seedRoles";
import { PERMISSION } from "../shared/auth/permissions";
import { apiRequest } from "../shared/api/client";

vi.mock("../shared/api/client", async (importOriginal) => {
  const { mockApiClient } = await import("../test/apiMock");
  return mockApiClient(await importOriginal<object>());
});

const TIMEOUT = { timeout: 4000 };

const callcenterAgent = (extra: string[] = []) =>
  seededUser("callcenter", { permissions: [...SEEDED_ROLE_PERMISSIONS.callcenter, PERMISSION.BRANCHES_VIEW, ...extra] as never });

const CUSTOMER = {
  id: "cust-1",
  name: "منى أحمد",
  isBlocked: false,
  blockReason: null,
  notes: "بتحب الفطير مقرمش",
  phones: [{ id: "ph-1", phone: "01001234567", label: null, isPrimary: true }],
  addresses: [{ id: "addr-1", label: "البيت", addressDetails: "سموحة - شارع فوزي معاذ - عمارة 5", area: "سموحة", distinguishingMark: null, isDefault: true }],
};

beforeEach(() => {
  apiMock.reset();
  vi.mocked(apiRequest).mockClear();
  apiMock.responses = {
    "/branches": [
      { id: "b-ibrahimia", name: "الإبراهيمية" },
      { id: "b-asafra", name: "العصافرة" },
    ],
    "/delivery-areas": [{ id: "area-smouha", name: "سموحة", branchId: "b-ibrahimia", deliveryFee: 15, isActive: true }],
    "/catalog/layout": { combosPosition: 99 },
    "/catalog/categories": [{ id: "c1", name: "فطير", displayOrder: 1, menuGroup: "regular", isActive: true }],
    "/catalog/items": [
      { id: "i1", kind: "item", categoryId: "c1", name: "فطير جبنة", description: null, imageUrl: null, isBest: false, isActive: true, variants: [{ id: "v1", label: "عادي", price: 50, talabatPrice: 60 }] },
    ],
    "/customers/lookup": [CUSTOMER],
    "/orders": { items: [], total: 0, limit: 5, offset: 0 },
  };
});

async function findCustomer() {
  fireEvent.change(await screen.findByLabelText("رقم التليفون", undefined, TIMEOUT), { target: { value: "01001234567" } });
  fireEvent.click(screen.getByRole("button", { name: "بحث" }));
  fireEvent.click(await screen.findByRole("button", { name: /منى أحمد/ }, TIMEOUT));
}

function postedOrder() {
  const call = vi.mocked(apiRequest).mock.calls.find(([path, init]) => path === "/orders" && (init as { method?: string } | undefined)?.method === "POST");
  return (call?.[1] as { body: Record<string, unknown> } | undefined)?.body;
}

describe("CallCenterPage", () => {
  it("finds the customer by phone, routes the address area to its branch and sends a call center delivery order", async () => {
    renderWithAuth(<CallCenterPage />, { user: callcenterAgent(), route: "/callcenter" });
    await findCustomer();

    expect(await screen.findByText("📌 بتحب الفطير مقرمش")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("الفرع اللي هيوصّل")).toHaveValue("b-ibrahimia"));
    expect(screen.getByLabelText("منطقة التوصيل")).toHaveValue("area-smouha");
    expect(screen.getByLabelText("رسوم التوصيل").tagName).toBe("P");

    fireEvent.click(await screen.findByRole("button", { name: /فطير جبنة/ }, TIMEOUT));
    expect(screen.getByTestId("callcenter-total")).toHaveTextContent("65ج");

    fireEvent.change(screen.getByLabelText("الفرع اللي هيوصّل"), { target: { value: "b-asafra" } });
    expect(screen.getByText(/غيّرت الفرع المقترح/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "تسجيل الطلب وإرساله للفرع" }));
    await waitFor(() => expect(postedOrder()).toBeDefined());
    expect(postedOrder()).toMatchObject({
      branchId: "b-asafra",
      orderType: "delivery",
      source: "callcenter",
      customerId: "cust-1",
      customerAddressId: "addr-1",
      deliveryAreaId: "area-smouha",
      deliveryFee: undefined,
      items: [{ variantId: "v1", quantity: 1 }],
    });
  });

  it("lets an agent with the override permission change the delivery fee", async () => {
    renderWithAuth(<CallCenterPage />, { user: callcenterAgent([PERMISSION.ORDERS_DELIVERY_FEE_OVERRIDE]), route: "/callcenter" });
    await findCustomer();
    const fee = await screen.findByLabelText("رسوم التوصيل");
    fireEvent.change(fee, { target: { value: "0" } });
    fireEvent.click(await screen.findByRole("button", { name: /فطير جبنة/ }, TIMEOUT));
    expect(screen.getByTestId("callcenter-total")).toHaveTextContent("50ج");
  });

  it("offers a quick inline sign-up when nobody has the phone number", async () => {
    apiMock.responses["/customers/lookup"] = [];
    renderWithAuth(<CallCenterPage />, { user: callcenterAgent(), route: "/callcenter" });
    fireEvent.change(await screen.findByLabelText("رقم التليفون", undefined, TIMEOUT), { target: { value: "01112223334" } });
    fireEvent.click(screen.getByRole("button", { name: "بحث" }));
    expect(await screen.findByRole("form", { name: "عميل جديد" }, TIMEOUT)).toBeInTheDocument();
    expect(screen.getByLabelText("موبايل العميل الجديد")).toHaveValue("01112223334");
    expect(screen.getByRole("button", { name: "تسجيل الطلب وإرساله للفرع" })).toBeDisabled();
  });
});
