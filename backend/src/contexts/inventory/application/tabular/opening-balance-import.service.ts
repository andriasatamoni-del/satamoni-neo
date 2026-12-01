import { Inject, Injectable } from "@nestjs/common";
import { TabularService, type TabularFile, type UploadedTabularFile } from "../../../../shared/tabular/tabular.service";
import { TabularFileError } from "../../../../shared/tabular/tabular-errors";
import type { SpreadsheetFormat } from "../../../../shared/tabular/file/spreadsheet-format";
import { normalizeForMatching } from "../../../../shared/tabular/sheet/text-matching";
import { INVENTORY_ITEM_REPOSITORY, type InventoryItemRepositoryPort } from "../../domain/ports/inventory-item-repository.port";
import { OPENING_BALANCE_REPOSITORY, type OpeningBalanceRepositoryPort } from "../../domain/ports/opening-balance-repository.port";
import type { InventoryItem } from "../../domain/inventory-item.aggregate";
import { OPENING_BALANCE_SHEET, type OpeningBalanceSheetRow } from "./opening-balance.sheet";

export interface OpeningBalancePreviewLine {
  row: number;
  inventoryItemId: string;
  itemName: string;
  unit: string;
  quantity: number;
  unitCost: number;
  totalValue: number;
  matchedBy: "code" | "name";
  costFromItem: boolean;
}

export interface OpeningBalanceUnmatchedRow {
  row: number;
  code: string | null;
  name: string | null;
  quantity: number | null;
  unitCost: number | null;
  reason: string;
}

export interface OpeningBalanceImportPreview {
  totalRows: number;
  skippedRows: number;
  totalValue: number;
  lines: OpeningBalancePreviewLine[];
  unmatched: OpeningBalanceUnmatchedRow[];
}

interface ItemIndex {
  byCode: Map<string, InventoryItem>;
  byName: Map<string, InventoryItem>;
}

function indexItems(items: InventoryItem[]): ItemIndex {
  const byCode = new Map<string, InventoryItem>();
  const byName = new Map<string, InventoryItem>();
  for (const item of items) {
    byCode.set(item.id.toLowerCase(), item);
    if (item.legacyInventoryItemId !== null) byCode.set(String(item.legacyInventoryItemId), item);
    byName.set(normalizeForMatching(item.name), item);
  }
  return { byCode, byName };
}

function matchItem(index: ItemIndex, row: OpeningBalanceSheetRow): { item: InventoryItem; matchedBy: "code" | "name" } | null {
  const code = row.code?.trim().toLowerCase();
  if (code) {
    const byCode = index.byCode.get(code);
    if (byCode) return { item: byCode, matchedBy: "code" };
  }
  const name = row.name?.trim();
  if (name) {
    const byName = index.byName.get(normalizeForMatching(name));
    if (byName) return { item: byName, matchedBy: "name" };
  }
  return null;
}

@Injectable()
export class OpeningBalanceImportService {
  constructor(
    @Inject(INVENTORY_ITEM_REPOSITORY) private readonly items: InventoryItemRepositoryPort,
    @Inject(OPENING_BALANCE_REPOSITORY) private readonly documents: OpeningBalanceRepositoryPort,
    private readonly tabular: TabularService
  ) {}

  async template(format: SpreadsheetFormat): Promise<TabularFile> {
    const items = await this.items.list();
    const rows: OpeningBalanceSheetRow[] = items.map((item) => ({
      code: item.id,
      name: item.name,
      unit: item.unit,
      quantity: null,
      unitCost: item.unitCost === null ? null : Number(item.unitCost),
    }));
    const file = await this.tabular.export(OPENING_BALANCE_SHEET, rows, format);
    return { ...file, fileName: `${OPENING_BALANCE_SHEET.name}-template.${format}` };
  }

  async preview(branchId: string, file: UploadedTabularFile | undefined): Promise<OpeningBalanceImportPreview> {
    const read = await this.tabular.readFile(OPENING_BALANCE_SHEET, file);
    const headerIssues = read.issues.filter((issue) => issue.row === 1);
    if (headerIssues.length > 0) throw new TabularFileError(headerIssues.map((issue) => issue.message).join(" - "));

    const index = indexItems(await this.items.list());
    const alreadyPosted = new Set((await this.documents.listEffectiveItems(branchId)).map((p) => p.inventoryItemId));
    const firstRowOfItem = new Map<string, number>();
    const lines: OpeningBalancePreviewLine[] = [];
    const unmatched: OpeningBalanceUnmatchedRow[] = read.issues.map((issue) => ({
      row: issue.row,
      code: null,
      name: null,
      quantity: null,
      unitCost: null,
      reason: issue.column ? `${issue.column}: ${issue.message}` : issue.message,
    }));
    let skippedRows = 0;

    for (const { line, values } of read.rows) {
      const quantity = values.quantity ?? null;
      const unitCost = values.unitCost ?? null;
      if (quantity === null) {
        skippedRows++;
        continue;
      }
      const reject = (reason: string) =>
        unmatched.push({ row: line, code: values.code ?? null, name: values.name ?? null, quantity, unitCost, reason });

      if (!values.code?.trim() && !values.name?.trim()) {
        reject("مفيش كود ولا اسم صنف");
        continue;
      }
      const match = matchItem(index, values);
      if (!match) {
        reject("الصنف مش موجود في أصناف المخزون (أو متشال)");
        continue;
      }
      const firstRow = firstRowOfItem.get(match.item.id);
      if (firstRow !== undefined) {
        reject(`الصنف متكرر - موجود في السطر ${firstRow}`);
        continue;
      }
      firstRowOfItem.set(match.item.id, line);
      if (alreadyPosted.has(match.item.id)) {
        reject("الصنف ليه رصيد أول المدة مترحّل بالفعل في المكان ده");
        continue;
      }
      const cost = unitCost ?? (match.item.unitCost === null ? 0 : Number(match.item.unitCost));
      lines.push({
        row: line,
        inventoryItemId: match.item.id,
        itemName: match.item.name,
        unit: match.item.unit,
        quantity,
        unitCost: cost,
        totalValue: quantity * cost,
        matchedBy: match.matchedBy,
        costFromItem: unitCost === null,
      });
    }

    unmatched.sort((a, b) => a.row - b.row);
    return {
      totalRows: read.totalRows,
      skippedRows,
      totalValue: Math.round(lines.reduce((sum, l) => sum + l.totalValue, 0) * 100) / 100,
      lines,
      unmatched,
    };
  }
}
