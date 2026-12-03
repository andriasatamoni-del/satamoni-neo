import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { OrderTrackingPage } from "./OrderTrackingPage";
import { renderWithAuth } from "../../test/render";
import { apiMock } from "../../test/apiMock";
import { seededUser } from "../../test/seedRoles";
import { apiRequest } from "../../shared/api/client";
import type { OrderTrackingResponse, TrackedOrder } from "./trackingTypes";

vi.mock("../../shared/api/client", async (importOriginal) => {
  const { mockApiClient } = await import("../../test/apiMock");
  return mockApiClient(await importOriginal<object>());
});

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

function order(id: string, overrides: Partial<TrackedOrder> = {}): TrackedOrder {
  return {
    id,
    branchId: "branch-1",
    branchName: "سموحة",
    createdAt: minutesAgo(10),
    orderType: "delivery",
    source: "pos",
    customerName: "أحمد",
    customerPhone: "01012345678",
    addressDetails: "سموحة",
    customerNotes: null,
    total: 120,
    status: "preparing",
    kitchenStatus: "NEW",
    kitchenAcceptedAt: null,
    kitchenReadyAt: null,
    stage: "not_started",
    assignment: null,
    ...overrides,
  };
}

const assignment = (status: string, extra: Partial<NonNullable<TrackedOrder["assignment"]>> = {}) => ({
  id: "assign-1", status, driverId: "driver-1", driverName: "حسن الطيار", driverPhone: "01099999999",
  assignedAt: minutesAgo(5), deliveredAt: null, collectedAmount: null, settled: false, ...extra,
});

const ORDERS = [
  order("aaaaaaaa-new", { orderType: "takeaway" }),
  order("bbbbbbbb-ready", { stage: "ready", kitchenStatus: "READY", assignment: assignment("ASSIGNED") }),
  order("cccccccc-late", { stage: "preparing", kitchenStatus: "PREPARING", createdAt: minutesAgo(70) }),
  order("dddddddd-done", {
    stage: "collected", status: "completed", kitchenStatus: "READY",
    assignment: assignment("DELIVERED", { id: "assign-2", deliveredAt: minutesAgo(1), settled: true }),
  }),
];

function setResponse(items: TrackedOrder[] = ORDERS) {
  const response: OrderTrackingResponse = {
    items,
    total: items.length,
    limit: 50,
    offset: 0,
    totalValue: items.reduce((s, o) => s + o.total, 0),
    counts: { not_started: 1, preparing: 1, ready: 1, on_the_way: 0, collected: 1, cancelled: 0, all: 4 },
    drivers: [{ id: "driver-1", name: "حسن الطيار", branchId: "branch-1" }],
    from: "2026-05-01",
    to: "2026-05-01",
    lateAfterMinutes: 45,
  };
  apiMock.responses["/orders/tracking"] = response;
}

const trackingCalls = () => apiMock.calls.filter((c) => c.startsWith("/orders/tracking"));
const row = (id: string) => screen.getByTestId(`tracking-row-${id}`);

beforeEach(() => {
  apiMock.reset();
  vi.mocked(apiRequest).mockClear();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => undefined)));
  setResponse();
});

describe("OrderTrackingPage", () => {
  it("shows the stage tabs with their counts, the grid and the totals of the listed orders", async () => {
    renderWithAuth(<OrderTrackingPage />, { user: seededUser("branch_manager") });

    expect(await screen.findByText("لم يتم التحضير (1)")).toBeInTheDocument();
    expect(screen.getByText("الكل (4)")).toBeInTheDocument();
    expect(within(row("dddddddd-done")).getByText("حسن الطيار")).toBeInTheDocument();
    expect(within(row("dddddddd-done")).getByText("اتسوّى مع الطيار")).toBeInTheDocument();
    expect(screen.getByTestId("tracking-count")).toHaveTextContent("4");
    expect(screen.getByTestId("tracking-total")).toHaveTextContent("480ج");
  });

  it("asks for the current business day by default and switches stage from the tabs", async () => {
    renderWithAuth(<OrderTrackingPage />, { user: seededUser("branch_manager") });
    await screen.findByText("في الطريق (0)");

    const first = trackingCalls()[0];
    expect(first).toMatch(/from=\d{4}-\d{2}-\d{2}/);
    expect(first).not.toContain("stage=");

    fireEvent.click(screen.getByText("في الطريق (0)"));
    await waitFor(() => expect(trackingCalls().some((c) => c.includes("stage=on_the_way"))).toBe(true));
  });

  it("highlights orders older than the late threshold", async () => {
    renderWithAuth(<OrderTrackingPage />, { user: seededUser("branch_manager") });

    const late = await screen.findByTestId("tracking-row-cccccccc-late");
    expect(late).toHaveClass("bg-red-50");
    expect(within(late).getByTestId("since-creation")).toHaveTextContent("متأخر");
    expect(row("aaaaaaaa-new")).not.toHaveClass("bg-red-50");
  });

  it("gives a branch manager the dispatch, delivery and kitchen actions", async () => {
    renderWithAuth(<OrderTrackingPage />, { user: seededUser("branch_manager") });

    const ready = await screen.findByTestId("tracking-row-bbbbbbbb-ready");
    fireEvent.click(within(ready).getByRole("button", { name: "خرج مع الطيار" }));

    await waitFor(() => {
      const calls = vi.mocked(apiRequest).mock.calls.filter(([, init]) => init?.method === "PATCH");
      expect(calls.map(([path, init]) => [path, init?.body])).toEqual([
        ["/delivery/assignments/assign-1/status", { status: "OUT_FOR_DELIVERY" }],
        ["/orders/bbbbbbbb-ready/status", { status: "out_for_delivery" }],
      ]);
    });

    expect(within(row("aaaaaaaa-new")).getByRole("button", { name: "قبول وطباعة" })).toBeInTheDocument();
    expect(within(row("aaaaaaaa-new")).getByRole("button", { name: "تم التسليم" })).toBeInTheDocument();
    expect(within(row("cccccccc-late")).getByRole("button", { name: "تعيين" })).toBeInTheDocument();
    expect(within(row("dddddddd-done")).queryAllByRole("button")).toHaveLength(0);
  });

  it("assigns a driver to an unassigned delivery order", async () => {
    renderWithAuth(<OrderTrackingPage />, { user: seededUser("branch_manager") });

    const late = await screen.findByTestId("tracking-row-cccccccc-late");
    fireEvent.change(within(late).getByLabelText("اختار الطيار"), { target: { value: "driver-1" } });
    fireEvent.click(within(late).getByRole("button", { name: "تعيين" }));

    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith("/delivery/assignments", { method: "POST", body: { orderId: "cccccccc-late", driverId: "driver-1" } })
    );
  });

  it("only offers a cashier the kitchen step, without dispatch or closing and without a branch picker", async () => {
    renderWithAuth(<OrderTrackingPage />, { user: seededUser("cashier") });

    const newRow = await screen.findByTestId("tracking-row-aaaaaaaa-new");
    expect(within(newRow).getByRole("button", { name: "قبول وطباعة" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "خرج مع الطيار" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "تم التسليم" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "تعيين" })).not.toBeInTheDocument();
    expect(screen.queryByText("كل الفروع")).not.toBeInTheDocument();
    expect(trackingCalls()[0]).not.toContain("branchId=");
  });

  it("lets a company-wide user pick the branch", async () => {
    apiMock.responses["/branches"] = [{ id: "branch-2", name: "المنشية" }];
    renderWithAuth(<OrderTrackingPage />, { user: seededUser("admin") });

    await screen.findByText("كل الفروع");
    fireEvent.change(screen.getByDisplayValue("كل الفروع"), { target: { value: "branch-2" } });
    await waitFor(() => expect(trackingCalls().some((c) => c.includes("branchId=branch-2"))).toBe(true));
  });
});
