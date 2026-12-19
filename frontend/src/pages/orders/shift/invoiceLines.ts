export interface InvoiceLineDraft {
  key: string;
  description: string;
  inventoryItemId: string | null;
  unit: string;
  quantity: string;
  unitPrice: string;
}

export interface InvoiceLinePayload {
  description: string;
  inventoryItemId?: string;
  unit?: string;
  quantity: number;
  unitPrice: number;
}

function isBlank(line: InvoiceLineDraft): boolean {
  return !line.description.trim() && !line.unitPrice.trim();
}

// البنود الجاهزة للإرسال؛ null لو فيه بند ناقص (البنود الفاضية خالص بتتساب)
export function invoiceLinesPayload(lines: InvoiceLineDraft[]): InvoiceLinePayload[] | null {
  const payload: InvoiceLinePayload[] = [];
  for (const line of lines) {
    if (isBlank(line)) continue;
    const quantity = Number(line.quantity);
    const unitPrice = Number(line.unitPrice);
    if (!line.description.trim() || !(quantity > 0) || line.unitPrice.trim() === "" || !(unitPrice >= 0)) return null;
    payload.push({
      description: line.description.trim(),
      ...(line.inventoryItemId ? { inventoryItemId: line.inventoryItemId } : {}),
      ...(line.unit.trim() ? { unit: line.unit.trim() } : {}),
      quantity,
      unitPrice,
    });
  }
  return payload;
}

export function invoiceTotal(lines: InvoiceLineDraft[]): number {
  const total = lines.reduce((sum, line) => {
    const value = Number(line.quantity) * Number(line.unitPrice);
    return sum + (Number.isFinite(value) && value > 0 ? value : 0);
  }, 0);
  return Math.round(total * 100) / 100;
}
