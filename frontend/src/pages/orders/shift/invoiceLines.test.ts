import { describe, expect, it } from "vitest";
import { invoiceLinesPayload, invoiceTotal, type InvoiceLineDraft } from "./invoiceLines";

const line = (patch: Partial<InvoiceLineDraft>): InvoiceLineDraft => ({ key: "k", description: "", inventoryItemId: null, unit: "", quantity: "1", unitPrice: "", ...patch });

describe("invoice lines", () => {
  it("builds the payload and total from quantity × price, skipping blank rows", () => {
    const lines = [line({ description: "طماطم", inventoryItemId: "inv-1", unit: "كجم", quantity: "2.5", unitPrice: "20" }), line({ description: "أكياس", quantity: "3", unitPrice: "5" }), line({})];
    expect(invoiceLinesPayload(lines)).toEqual([
      { description: "طماطم", inventoryItemId: "inv-1", unit: "كجم", quantity: 2.5, unitPrice: 20 },
      { description: "أكياس", quantity: 3, unitPrice: 5 },
    ]);
    expect(invoiceTotal(lines)).toBe(65);
  });

  it("refuses a half-filled row", () => {
    expect(invoiceLinesPayload([line({ description: "طماطم", unitPrice: "" })])).toBeNull();
    expect(invoiceLinesPayload([line({ description: "طماطم", quantity: "0", unitPrice: "5" })])).toBeNull();
  });
});
