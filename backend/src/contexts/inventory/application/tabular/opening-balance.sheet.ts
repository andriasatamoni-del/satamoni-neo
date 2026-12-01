import { column } from "../../../../shared/tabular/sheet/sheet-column";
import { defineSheet, type SheetRow } from "../../../../shared/tabular/sheet/sheet-definition";

export const OPENING_BALANCE_SHEET = defineSheet({
  name: "opening-balance",
  sheetName: "رصيد أول المدة",
  columns: [
    column.text("code", "كود الصنف", { maxLength: 100 }).withWidth(38),
    column.text("name", "اسم الصنف", { maxLength: 200 }).withWidth(32),
    column.text("unit", "الوحدة", { maxLength: 50 }).withWidth(12),
    column.number("quantity", "الكمية", { min: 0 }).withWidth(14),
    column.number("unitCost", "تكلفة الوحدة", { min: 0 }).withWidth(14),
  ],
});

export type OpeningBalanceSheetRow = SheetRow<typeof OPENING_BALANCE_SHEET>;
