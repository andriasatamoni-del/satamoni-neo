import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { OpeningBalanceTab } from "./OpeningBalanceTab";
import { InventoryPage } from "../InventoryPage";
import { renderWithAuth } from "../../test/render";
import { apiMock } from "../../test/apiMock";
import { seededUser } from "../../test/seedRoles";
import { apiRequest } from "../../shared/api/client";
import { previewTabularImport } from "../../shared/api/tabular";
import { PERMISSION } from "../../shared/auth/permissions";
import type { OpeningBalancePreview } from "./types";

vi.mock("../../shared/api/client", async (importOriginal) => {
  const { mockApiClient } = await import("../../test/apiMock");
  return mockApiClient(await importOriginal<object>());
});

vi.mock("../../shared/api/tabular", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  previewTabularImport: vi.fn(),
  downloadTabularTemplate: vi.fn(),
}));

const BRANCH = { id: "branch-1", name: "المخزن الرئيسي" };
const ITEMS = [
  { id: "rice", name: "أرز", unit: "كيلو", unitCost: 20, itemType: "raw", negativeStockPolicy: "STRICT" },
  { id: "oil", name: "زيت", unit: "لتر", unitCost: null, itemType: "raw", negativeStockPolicy: "STRICT" },
  { id: "sauce", name: "صوص", unit: "كيلو", unitCost: 50, itemType: "manufactured", negativeStockPolicy: "STRICT" },
  { id: "sugar", name: "سكر", unit: "كيلو", unitCost: 15, itemType: "raw", negativeStockPolicy: "STRICT" },
];
const POSTED = [{ inventoryItemId: "sugar", openingBalanceId: "doc-old", quantity: 7, unitCost: 15 }];
const DOCUMENTS = [
  {
    id: "doc-old", branchId: "branch-1", balanceDate: "2026-11-30", status: "POSTED", notes: null, totalValue: 105,
    lineCount: 1, createdAt: "2026-11-30T10:00:00Z", postedAt: "2026-11-30T10:00:00Z", reversedAt: null, reversalReason: null,
  },
];

type Call = { path: string; method: string; body: unknown };
let calls: Call[] = [];

function mockServer() {
  calls = [];
  vi.mocked(apiRequest).mockImplementation(async (path: string, options: { method?: string; body?: unknown } = {}) => {
    const method = options.method ?? "GET";
    calls.push({ path, method, body: options.body });
    if (path === "/auth/me") return apiMock.user as never;
    if (path === "/branches") return [BRANCH] as never;
    if (path === "/inventory/items") return ITEMS as never;
    if (path.startsWith("/inventory/opening-balances/posted-items")) return POSTED as never;
    if (method === "GET" && path.startsWith("/inventory/opening-balances?")) return DOCUMENTS as never;
    if (method === "POST" && path === "/inventory/opening-balances") {
      return { id: "doc-new", branchId: "branch-1", balanceDate: "2026-12-01", status: "DRAFT", notes: null, totalValue: 0, lines: [] } as never;
    }
    if (method === "POST" && path === "/inventory/opening-balances/doc-new/post") {
      return { id: "doc-new", branchId: "branch-1", balanceDate: "2026-12-01", status: "POSTED", notes: null, totalValue: 1500, lines: [] } as never;
    }
    if (method === "POST" && path.endsWith("/reverse")) return { ...DOCUMENTS[0], status: "REVERSED", lines: [] } as never;
    return [] as never;
  });
}

function writes() {
  return calls.filter((c) => c.method !== "GET");
}

beforeEach(() => {
  apiMock.reset();
  mockServer();
  vi.mocked(previewTabularImport).mockReset();
});

async function renderTab(user = seededUser("admin")) {
  renderWithAuth(<OpeningBalanceTab />, { user });
  await screen.findByLabelText("كمية أرز");
}

describe("OpeningBalanceTab", () => {
  it("lists every active item, shows items already posted at the location as locked, and filters by search and type", async () => {
    await renderTab();
    expect(await screen.findByText("مترحّل: 7 × 15.00")).toBeInTheDocument();
    expect(screen.queryByLabelText("كمية سكر")).toBeNull();

    fireEvent.change(screen.getByLabelText("النوع"), { target: { value: "manufactured" } });
    expect(screen.queryByLabelText("كمية أرز")).toBeNull();
    expect(screen.getByLabelText("كمية صوص")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("النوع"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("بحث"), { target: { value: "زي" } });
    expect(screen.getByLabelText("كمية زيت")).toBeInTheDocument();
    expect(screen.queryByLabelText("كمية أرز")).toBeNull();
  });

  it("keeps a running total, using the item's current cost when none is typed", async () => {
    await renderTab();
    fireEvent.change(screen.getByLabelText("كمية أرز"), { target: { value: "50" } });
    expect(screen.getByTestId("opening-balance-total").textContent).toBe("1,000.00");

    fireEvent.change(screen.getByLabelText("كمية زيت"), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText("تكلفة زيت"), { target: { value: "50" } });
    expect(screen.getByTestId("opening-balance-total").textContent).toBe("1,500.00");
    expect(screen.getByTestId("opening-balance-count").textContent).toBe("2");
  });

  it("refuses to save a line without any known cost", async () => {
    await renderTab();
    fireEvent.change(screen.getByLabelText("كمية زيت"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "حفظ مسودة" }));
    expect(await screen.findByText('اكتب تكلفة الوحدة لصنف "زيت"')).toBeInTheDocument();
    expect(writes()).toHaveLength(0);
  });

  it("saves a draft with only the filled lines", async () => {
    await renderTab();
    fireEvent.change(screen.getByLabelText("تاريخ الرصيد"), { target: { value: "2026-11-30" } });
    fireEvent.change(screen.getByLabelText("كمية أرز"), { target: { value: "50" } });
    fireEvent.change(screen.getByLabelText("تكلفة أرز"), { target: { value: "22" } });
    fireEvent.click(screen.getByRole("button", { name: "حفظ مسودة" }));

    expect(await screen.findByText("اتحفظت المسودة - تقدر تكمّلها وترحّلها بعدين")).toBeInTheDocument();
    expect(writes()).toEqual([
      {
        path: "/inventory/opening-balances",
        method: "POST",
        body: { branchId: "branch-1", balanceDate: "2026-11-30", notes: undefined, lines: [{ inventoryItemId: "rice", quantity: 50, unitCost: 22 }] },
      },
    ]);
  });

  it("posts after confirmation: saves the draft then posts it", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await renderTab();
    fireEvent.change(screen.getByLabelText("كمية أرز"), { target: { value: "75" } });
    fireEvent.click(screen.getByRole("button", { name: "ترحيل" }));

    expect(await screen.findByText("اترحّل رصيد أول المدة بقيمة 1,500.00 جنيه")).toBeInTheDocument();
    expect(writes().map((c) => `${c.method} ${c.path}`)).toEqual(["POST /inventory/opening-balances", "POST /inventory/opening-balances/doc-new/post"]);
    expect((writes()[0].body as { lines: unknown[] }).lines).toEqual([{ inventoryItemId: "rice", quantity: 75, unitCost: 20 }]);
  });

  it("previews an imported file, lists the unmatched rows and moves only the matched ones into the grid", async () => {
    const preview: OpeningBalancePreview = {
      totalRows: 3,
      skippedRows: 0,
      totalValue: 440,
      lines: [{ row: 2, inventoryItemId: "rice", itemName: "أرز", unit: "كيلو", quantity: 20, unitCost: 22, totalValue: 440, matchedBy: "name", costFromItem: false }],
      unmatched: [
        { row: 3, code: null, name: "طحينة", quantity: 4, unitCost: 10, reason: "الصنف مش موجود في أصناف المخزون (أو متشال)" },
        { row: 4, code: null, name: "سكر", quantity: 2, unitCost: 15, reason: "الصنف ليه رصيد أول المدة مترحّل بالفعل في المكان ده" },
      ],
    };
    vi.mocked(previewTabularImport).mockResolvedValue(preview);
    await renderTab();

    fireEvent.change(screen.getByTestId("opening-balance-file"), { target: { files: [new File(["x"], "opening.xlsx")] } });
    const panel = await screen.findByTestId("opening-balance-preview");
    expect(previewTabularImport).toHaveBeenCalledWith("/inventory/opening-balances", expect.any(File), { branchId: "branch-1" });
    expect(within(panel).getByText("مطابق: 1")).toBeInTheDocument();
    expect(within(panel).getByText("مش مطابق: 2")).toBeInTheDocument();
    expect(within(panel).getByText("طحينة")).toBeInTheDocument();
    expect(within(panel).getByText("الصنف ليه رصيد أول المدة مترحّل بالفعل في المكان ده")).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: "نقل المطابق للجدول" }));
    await waitFor(() => expect(screen.queryByTestId("opening-balance-preview")).toBeNull());
    expect((screen.getByLabelText("كمية أرز") as HTMLInputElement).value).toBe("20");
    expect((screen.getByLabelText("تكلفة أرز") as HTMLInputElement).value).toBe("22");
    expect(screen.getByTestId("opening-balance-total").textContent).toBe("440.00");
    expect(writes()).toHaveLength(0);
  });

  it("reverses a posted document with a reason, only for users holding the reversal permission", async () => {
    await renderTab();
    fireEvent.click(await screen.findByRole("button", { name: "عكس" }));
    fireEvent.change(screen.getByLabelText("سبب العكس"), { target: { value: "كمية غلط" } });
    fireEvent.click(screen.getByRole("button", { name: "عكس المستند" }));
    await waitFor(() =>
      expect(writes()).toEqual([{ path: "/inventory/opening-balances/doc-old/reverse", method: "POST", body: { reason: "كمية غلط" } }])
    );
  });

  it("hides the reversal action from a user without its permission", async () => {
    await renderTab(seededUser("branch_manager", { permissions: [PERMISSION.INVENTORY_OPENING_BALANCE] }));
    expect(await screen.findByText("مترحّل", { selector: "span" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "عكس" })).toBeNull();
    expect(screen.getByRole("button", { name: "ترحيل" })).toBeInTheDocument();
  });
});

describe("InventoryPage opening balance tab", () => {
  it("is shown only to users with an opening balance permission", async () => {
    renderWithAuth(<InventoryPage />, { user: seededUser("branch_manager", { permissions: [PERMISSION.INVENTORY_ITEMS_VIEW] }) });
    expect(await screen.findByText("رصيد الفرع")).toBeInTheDocument();
    expect(screen.queryByText("رصيد أول المدة")).toBeNull();
  });

  it("opens for a user who only has the opening balance permission", async () => {
    renderWithAuth(<InventoryPage />, { user: seededUser("branch_manager", { permissions: [PERMISSION.INVENTORY_OPENING_BALANCE] }) });
    expect(await screen.findByLabelText("كمية أرز")).toBeInTheDocument();
    expect(screen.getAllByText("رصيد أول المدة").length).toBeGreaterThan(0);
  });
});
