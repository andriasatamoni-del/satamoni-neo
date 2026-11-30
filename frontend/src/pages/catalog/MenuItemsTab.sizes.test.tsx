import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { MenuItemsTab } from "./MenuItemsTab";
import { renderWithAuth } from "../../test/render";
import { apiMock } from "../../test/apiMock";
import { seededUser } from "../../test/seedRoles";
import { apiRequest } from "../../shared/api/client";

vi.mock("../../shared/api/client", async (importOriginal) => {
  const { mockApiClient } = await import("../../test/apiMock");
  return mockApiClient(await importOriginal<object>());
});

const SHAWARMA = {
  id: "item-shawarma", kind: "item", categoryId: null, name: "شاورما", description: null, imageUrl: null, isBest: false,
  isActive: true, awaitingRecipe: false, hasRecipe: true,
  variants: [
    { id: "v-small", label: "صغير", price: 50, talabatPrice: 60, hasRecipe: true },
    { id: "v-large", label: "كبير", price: 80, talabatPrice: 95, hasRecipe: true },
  ],
};

const RECIPES = [
  { id: "recipe-ready", name: "وصفة شاورما", ready: true },
  { id: "recipe-empty", name: "وصفة فاضية", ready: false },
];

const requestMock = vi.mocked(apiRequest);
const defaultRequest = requestMock.getMockImplementation()!;

function writes(method: string) {
  return requestMock.mock.calls
    .filter(([, init]) => (init as { method?: string } | undefined)?.method === method)
    .map(([path, init]) => ({ path, body: (init as { body?: unknown }).body }));
}

function type(element: HTMLElement, value: string) {
  fireEvent.change(element, { target: { value } });
}

function field(container: HTMLElement, label: string): HTMLElement {
  const caption = within(container).getByText(label, { selector: "label" });
  return caption.parentElement!.querySelector("input, select") as HTMLElement;
}

function dialog() {
  return screen.getByRole("button", { name: "إلغاء" }).closest("form") as HTMLFormElement;
}

async function renderTab() {
  renderWithAuth(<MenuItemsTab canManage categories={[{ id: "cat-1", name: "سندوتشات" } as never]} />, { user: seededUser("admin") });
  await screen.findByText("شاورما");
}

beforeEach(() => {
  apiMock.reset();
  requestMock.mockClear();
  requestMock.mockImplementation(defaultRequest);
  apiMock.responses = {
    "/catalog/items": { items: [SHAWARMA], total: 1, limit: 50, offset: 0 },
    "/catalog/menu-recipes/options": RECIPES,
  };
});

describe("add menu item dialog sizes", () => {
  it("sends every named size with its prices and recipe and skips rows without a name", async () => {
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: /إضافة صنف/ }));
    const form = within(dialog());

    type(field(dialog(), "اسم الصنف"), "كريب");
    type(form.getByLabelText("اسم الحجم 1"), " وسط ");
    type(form.getByLabelText("سعر الحجم 1"), "45.5");
    type(form.getByLabelText("سعر طلبات الحجم 1"), "55");
    await waitFor(() => expect(form.getByLabelText("وصفة الحجم 1").querySelectorAll("option")).toHaveLength(3));
    fireEvent.change(form.getByLabelText("وصفة الحجم 1"), { target: { value: "recipe-ready" } });

    fireEvent.click(form.getByRole("button", { name: /حجم تاني/ }));
    type(form.getByLabelText("اسم الحجم 2"), "عائلي");
    type(form.getByLabelText("سعر الحجم 2"), "120");
    type(form.getByLabelText("سعر طلبات الحجم 2"), "140");

    fireEvent.click(form.getByRole("button", { name: /حجم تاني/ }));
    expect(form.getByLabelText("اسم الحجم 3")).toBeTruthy();

    fireEvent.submit(dialog());

    await waitFor(() => expect(writes("POST")).toHaveLength(1));
    expect(writes("POST")[0]).toEqual({
      path: "/catalog/items",
      body: {
        kind: "item",
        name: "كريب",
        categoryId: undefined,
        variants: [
          { label: "وسط", price: 45.5, talabatPrice: 55, recipeId: "recipe-ready" },
          { label: "عائلي", price: 120, talabatPrice: 140, recipeId: undefined },
        ],
      },
    });
  });

  it("removes a size row and keeps the remaining rows' values", async () => {
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: /إضافة صنف/ }));
    const form = within(dialog());

    expect((form.getByLabelText("حذف الحجم 1") as HTMLButtonElement).disabled).toBe(true);

    type(field(dialog(), "اسم الصنف"), "بيتزا");
    type(form.getByLabelText("اسم الحجم 1"), "صغير");
    type(form.getByLabelText("سعر الحجم 1"), "70");
    type(form.getByLabelText("سعر طلبات الحجم 1"), "80");
    fireEvent.click(form.getByRole("button", { name: /حجم تاني/ }));
    type(form.getByLabelText("اسم الحجم 2"), "غلط");
    type(form.getByLabelText("سعر الحجم 2"), "1");
    type(form.getByLabelText("سعر طلبات الحجم 2"), "1");
    fireEvent.click(form.getByRole("button", { name: /حجم تاني/ }));
    type(form.getByLabelText("اسم الحجم 3"), "كبير");
    type(form.getByLabelText("سعر الحجم 3"), "110");
    type(form.getByLabelText("سعر طلبات الحجم 3"), "125");

    fireEvent.click(form.getByLabelText("حذف الحجم 2"));
    expect(form.queryByLabelText("اسم الحجم 3")).toBeNull();
    expect((form.getByLabelText("اسم الحجم 2") as HTMLInputElement).value).toBe("كبير");
    expect((form.getByLabelText("سعر الحجم 2") as HTMLInputElement).value).toBe("110");

    fireEvent.submit(dialog());
    await waitFor(() => expect(writes("POST")).toHaveLength(1));
    expect((writes("POST")[0].body as { variants: unknown[] }).variants).toEqual([
      { label: "صغير", price: 70, talabatPrice: 80, recipeId: undefined },
      { label: "كبير", price: 110, talabatPrice: 125, recipeId: undefined },
    ]);
  });

  it("blocks two sizes with the same name before calling the API", async () => {
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: /إضافة صنف/ }));
    const form = within(dialog());

    type(field(dialog(), "اسم الصنف"), "بيتزا");
    type(form.getByLabelText("اسم الحجم 1"), "وسط");
    fireEvent.click(form.getByRole("button", { name: /حجم تاني/ }));
    type(form.getByLabelText("اسم الحجم 2"), " وسط");

    fireEvent.submit(dialog());

    expect(await form.findByText('الحجم "وسط" متكرر')).toBeTruthy();
    expect(writes("POST")).toHaveLength(0);
  });

  it("marks the prices of a named size as required and leaves an empty row optional", async () => {
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: /إضافة صنف/ }));
    const form = within(dialog());

    expect((form.getByLabelText("سعر الحجم 1") as HTMLInputElement).required).toBe(false);
    type(form.getByLabelText("اسم الحجم 1"), "صغير");
    expect((form.getByLabelText("سعر الحجم 1") as HTMLInputElement).required).toBe(true);
    expect((form.getByLabelText("سعر طلبات الحجم 1") as HTMLInputElement).required).toBe(true);
    expect((form.getByLabelText("سعر الحجم 1") as HTMLInputElement).min).toBe("0");
  });

  it("sends a single addon price without a category", async () => {
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: /إضافة صنف/ }));
    const form = within(dialog());

    fireEvent.click(form.getByRole("radio", { name: "إضافة" }));
    expect(form.queryByLabelText("اسم الحجم 1")).toBeNull();
    type(field(dialog(), "اسم الإضافة"), "جبنة زيادة");
    type(field(dialog(), "السعر"), "15");
    type(field(dialog(), "سعر طلبات"), "18");

    fireEvent.submit(dialog());
    await waitFor(() => expect(writes("POST")).toHaveLength(1));
    expect(writes("POST")[0].body).toEqual({
      kind: "addon",
      name: "جبنة زيادة",
      categoryId: undefined,
      variants: [{ label: "عادي", price: 15, talabatPrice: 18, recipeId: undefined }],
    });
  });

  it("shows the server error and keeps the dialog open", async () => {
    const { ApiError } = await vi.importActual<typeof import("../../shared/api/client")>("../../shared/api/client");
    await renderTab();
    requestMock.mockImplementation(async (path, init) => {
      if ((init as { method?: string } | undefined)?.method === "POST") throw new ApiError("اسم الصنف موجود", 400);
      return defaultRequest(path, init);
    });
    fireEvent.click(screen.getByRole("button", { name: /إضافة صنف/ }));
    const form = within(dialog());
    type(field(dialog(), "اسم الصنف"), "شاورما");
    fireEvent.submit(dialog());

    expect(await form.findByText("اسم الصنف موجود")).toBeTruthy();
    expect(screen.getByRole("button", { name: "حفظ" })).toBeTruthy();
  });
});

describe("add size to an existing item", () => {
  it("posts the new size with its prices and recipe", async () => {
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: /حجم$/ }));
    const form = within(dialog());

    expect(form.getByText("الأحجام الحالية: صغير، كبير")).toBeTruthy();
    expect(form.getByText(/الصنف هيتوقف/)).toBeTruthy();

    type(field(dialog(), "اسم الحجم"), " عائلي ");
    type(field(dialog(), "السعر"), "150");
    type(field(dialog(), "سعر طلبات"), "175");
    await waitFor(() => expect(form.getByLabelText("وصفة الحجم الجديد").querySelectorAll("option")).toHaveLength(3));
    fireEvent.change(form.getByLabelText("وصفة الحجم الجديد"), { target: { value: "recipe-ready" } });
    expect(form.queryByText(/الصنف هيتوقف/)).toBeNull();

    fireEvent.submit(dialog());
    await waitFor(() => expect(writes("POST")).toHaveLength(1));
    expect(writes("POST")[0]).toEqual({
      path: "/catalog/items/item-shawarma/variants",
      body: { label: "عائلي", price: 150, talabatPrice: 175, recipeId: "recipe-ready" },
    });
    await waitFor(() => expect(screen.queryByLabelText("اسم الحجم")).toBeNull());
  });

  it("refuses a size name the item already has", async () => {
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: /حجم$/ }));
    const form = within(dialog());

    type(field(dialog(), "اسم الحجم"), "كبير ");
    type(field(dialog(), "السعر"), "90");
    type(field(dialog(), "سعر طلبات"), "100");
    fireEvent.submit(dialog());

    expect(await form.findByText("الحجم \"كبير\" موجود بالفعل في شاورما")).toBeTruthy();
    expect(writes("POST")).toHaveLength(0);
  });
});

describe("inline size price edit", () => {
  it("saves a changed regular price for that size only", async () => {
    await renderTab();
    const input = screen.getByLabelText("السعر شاورما كبير");
    expect(screen.queryByLabelText("حفظ سعر شاورما كبير")).toBeNull();

    type(input, "85");
    fireEvent.click(screen.getByLabelText("حفظ سعر شاورما كبير"));

    await waitFor(() => expect(writes("PATCH")).toHaveLength(1));
    expect(writes("PATCH")[0]).toEqual({ path: "/catalog/items/item-shawarma/variants/v-large", body: { price: 85 } });
  });

  it("saves the Talabat price when the Talabat prices are shown", async () => {
    await renderTab();
    fireEvent.click(screen.getByRole("radio", { name: /أسعار طلبات/ }));
    const input = screen.getByLabelText("سعر طلبات شاورما صغير") as HTMLInputElement;
    expect(input.value).toBe("60");

    type(input, "65");
    fireEvent.click(screen.getByLabelText("حفظ سعر شاورما صغير"));

    await waitFor(() => expect(writes("PATCH")).toHaveLength(1));
    expect(writes("PATCH")[0]).toEqual({ path: "/catalog/items/item-shawarma/variants/v-small", body: { talabatPrice: 65 } });
  });

  it("offers no save for an unchanged or empty price", async () => {
    await renderTab();
    const input = screen.getByLabelText("السعر شاورما صغير");
    type(input, "50");
    expect(screen.queryByLabelText("حفظ سعر شاورما صغير")).toBeNull();
    type(input, "");
    expect(screen.queryByLabelText("حفظ سعر شاورما صغير")).toBeNull();
  });

  it("offers no save for a negative price", async () => {
    await renderTab();
    type(screen.getByLabelText("السعر شاورما صغير"), "-50");
    expect(screen.queryByLabelText("حفظ سعر شاورما صغير")).toBeNull();
  });
});
