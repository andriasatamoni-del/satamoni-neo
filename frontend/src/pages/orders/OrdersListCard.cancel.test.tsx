import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { OrdersListCard, useOrdersListState } from "./OrdersListCard";
import { renderWithAuth } from "../../test/render";
import { apiMock } from "../../test/apiMock";
import { seededUser } from "../../test/seedRoles";
import { apiRequest } from "../../shared/api/client";
import type { Order, OrderLine } from "./posTypes";

vi.mock("../../shared/api/client", async (importOriginal) => {
  const { mockApiClient } = await import("../../test/apiMock");
  return mockApiClient(await importOriginal<object>());
});

vi.mock("../../shared/api/orderLiveUpdates", () => ({ useOrderLiveUpdates: () => ({ connected: true }) }));

const requestMock = vi.mocked(apiRequest);
const defaultRequest = requestMock.getMockImplementation()!;

function order(id: string, status: string, extra: Partial<Order> = {}): Order {
  return {
    id,
    branchId: "branch-1",
    orderType: "takeaway",
    tableNumber: null,
    customerName: null,
    customerPhone: null,
    items: [{ id: `${id}-line`, menuItemId: "m1", variantId: "v1", comboId: null, quantity: 1, unitPrice: 50, lineTotal: 50, addons: [] }],
    subtotal: 50,
    discount: 0,
    total: 50,
    status,
    kitchenStatus: "NEW",
    paymentMethodId: null,
    source: "pos",
    createdBy: "user-1",
    createdAt: new Date().toISOString(),
    ...extra,
  };
}

function Screen({ canManageOrders }: { canManageOrders: boolean }) {
  const listState = useOrdersListState();
  return <OrdersListCard listState={listState} branchId="branch-1" canManageOrders={canManageOrders} describeOrderLine={(l: OrderLine) => `بند ${l.id}`} />;
}

function cancelCalls() {
  return requestMock.mock.calls
    .filter(([path]) => String(path).endsWith("/cancel"))
    .map(([path, init]) => ({ path, init }));
}

function rowOf(text: RegExp) {
  return screen.getByText(text).closest("tr") as HTMLElement;
}

async function renderList(canManageOrders: boolean, role = canManageOrders ? "branch_manager" : "cashier") {
  renderWithAuth(<Screen canManageOrders={canManageOrders} />, { user: seededUser(role), route: "/orders" });
  await screen.findByText(/بند open-line/);
}

beforeEach(() => {
  apiMock.reset();
  requestMock.mockClear();
  requestMock.mockImplementation(defaultRequest);
  const list = [
    order("open", "preparing"),
    order("onroad", "out_for_delivery"),
    order("done", "completed"),
    order("gone", "cancelled", { cancellationReason: "العميل مردش على التليفون" }),
  ];
  apiMock.responses["/orders"] = { items: list, total: list.length, limit: 20, offset: 0 };
});

describe("cancelling an order from the orders list", () => {
  it("shows the cancel button only to a manager and only on open orders", async () => {
    await renderList(true);
    expect(within(rowOf(/بند open-line/)).getByRole("button", { name: "إلغاء" })).toBeTruthy();
    expect(within(rowOf(/بند onroad-line/)).getByRole("button", { name: "إلغاء" })).toBeTruthy();
    expect(within(rowOf(/بند done-line/)).queryByRole("button", { name: "إلغاء" })).toBeNull();
    expect(within(rowOf(/بند gone-line/)).queryByRole("button", { name: "إلغاء" })).toBeNull();
    expect(screen.getByText("سبب الإلغاء: العميل مردش على التليفون")).toBeTruthy();
  });

  it("hides the cancel button from a cashier", async () => {
    await renderList(false);
    expect(screen.queryByRole("button", { name: "إلغاء" })).toBeNull();
  });

  it("requires a reason before sending the cancel request", async () => {
    await renderList(true);
    fireEvent.click(within(rowOf(/بند open-line/)).getByRole("button", { name: "إلغاء" }));
    const reason = await screen.findByLabelText("سبب الإلغاء");
    const form = reason.closest("form") as HTMLFormElement;

    fireEvent.submit(form);
    expect(await within(form).findByText("اكتب سبب الإلغاء")).toBeTruthy();

    fireEvent.change(reason, { target: { value: "  لا " } });
    fireEvent.submit(form);
    expect(within(form).getByText("اكتب سبب الإلغاء")).toBeTruthy();
    expect(cancelCalls()).toHaveLength(0);
  });

  it("sends the trimmed reason, closes the dialog and reloads the list", async () => {
    await renderList(true);
    fireEvent.click(within(rowOf(/بند onroad-line/)).getByRole("button", { name: "إلغاء" }));
    const reason = await screen.findByLabelText("سبب الإلغاء");
    fireEvent.change(reason, { target: { value: "  العميل لغى الطلب  " } });
    const listLoadsBefore = apiMock.calls.filter((path) => path.startsWith("/orders?")).length;
    fireEvent.submit(reason.closest("form") as HTMLFormElement);

    await waitFor(() => expect(cancelCalls()).toHaveLength(1));
    expect(cancelCalls()[0]).toEqual({ path: "/orders/onroad/cancel", init: { method: "PATCH", body: { reason: "العميل لغى الطلب" } } });
    await waitFor(() => expect(screen.queryByLabelText("سبب الإلغاء")).toBeNull());
    await waitFor(() => expect(apiMock.calls.filter((path) => path.startsWith("/orders?")).length).toBeGreaterThan(listLoadsBefore));
  });

  it("keeps the dialog open with the server error", async () => {
    const { ApiError } = await vi.importActual<typeof import("../../shared/api/client")>("../../shared/api/client");
    requestMock.mockImplementation(async (path, init) => {
      if (String(path).endsWith("/cancel")) throw new ApiError("الطلب ده اتقفل بالفعل (مكتمل أو ملغي)، مينفعش تتعدّل حالته", 409);
      return defaultRequest(path, init);
    });
    await renderList(true);
    fireEvent.click(within(rowOf(/بند open-line/)).getByRole("button", { name: "إلغاء" }));
    const reason = await screen.findByLabelText("سبب الإلغاء");
    fireEvent.change(reason, { target: { value: "العميل لغى الطلب" } });
    fireEvent.submit(reason.closest("form") as HTMLFormElement);

    expect(await screen.findByText(/الطلب ده اتقفل بالفعل/)).toBeTruthy();
    expect(screen.getByLabelText("سبب الإلغاء")).toBeTruthy();
  });
});
