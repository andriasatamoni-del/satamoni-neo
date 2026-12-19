import { OpeningBalance } from "../../../src/contexts/inventory/domain/opening-balance.aggregate";
import {
  DuplicateOpeningBalanceItemError,
  EmptyOpeningBalanceError,
  InvalidOpeningBalanceLineError,
  OpeningBalanceNotDraftError,
  OpeningBalanceNotPostedError,
  OpeningBalanceReversalReasonRequiredError,
} from "../../../src/contexts/inventory/domain/errors";

const balanceDate = new Date("2026-12-01T00:00:00.000Z");

function draft(lines = [
  { inventoryItemId: "item-1", quantity: 10, unitCost: 2.5 },
  { inventoryItemId: "item-2", quantity: 3, unitCost: 100 },
]) {
  return OpeningBalance.draft({ branchId: "branch-1", balanceDate, lines, createdBy: "user-1" });
}

describe("OpeningBalance aggregate", () => {
  it("starts as a draft and totals quantity × unit cost", () => {
    const document = draft();
    expect(document.status).toBe("DRAFT");
    expect(document.isEffective).toBe(false);
    expect(document.lines.map((l) => l.totalValue)).toEqual([25, 300]);
    expect(document.totalValue).toBe(325);
  });

  it("rounds the document total to piasters", () => {
    const document = draft([{ inventoryItemId: "item-1", quantity: 3, unitCost: 0.3333 }]);
    expect(document.totalValue).toBe(1);
  });

  it("accepts a zero quantity and a zero cost", () => {
    const document = draft([{ inventoryItemId: "item-1", quantity: 0, unitCost: 0 }]);
    expect(document.totalValue).toBe(0);
  });

  it("rejects an empty document", () => {
    expect(() => draft([])).toThrow(EmptyOpeningBalanceError);
  });

  it("rejects a negative quantity or cost", () => {
    expect(() => draft([{ inventoryItemId: "item-1", quantity: -1, unitCost: 1 }])).toThrow(InvalidOpeningBalanceLineError);
    expect(() => draft([{ inventoryItemId: "item-1", quantity: 1, unitCost: -0.01 }])).toThrow(InvalidOpeningBalanceLineError);
    expect(() => draft([{ inventoryItemId: "item-1", quantity: Number.NaN, unitCost: 1 }])).toThrow(InvalidOpeningBalanceLineError);
  });

  it("rejects the same item twice in one document", () => {
    expect(() =>
      draft([
        { inventoryItemId: "item-1", quantity: 1, unitCost: 1 },
        { inventoryItemId: "item-1", quantity: 2, unitCost: 1 },
      ])
    ).toThrow(DuplicateOpeningBalanceItemError);
  });

  it("revises a draft, replacing its lines", () => {
    const document = draft();
    document.reviseDraft({ balanceDate, notes: "  جرد افتتاحي  ", lines: [{ inventoryItemId: "item-3", quantity: 4, unitCost: 5 }] });
    expect(document.notes).toBe("جرد افتتاحي");
    expect(document.lines).toHaveLength(1);
    expect(document.totalValue).toBe(20);
  });

  it("posts a draft once and becomes effective", () => {
    const document = draft();
    document.post("user-2");
    expect(document.status).toBe("POSTED");
    expect(document.isEffective).toBe(true);
    expect(document.postedBy).toBe("user-2");
    expect(document.postedAt).toBeInstanceOf(Date);
    expect(() => document.post("user-2")).toThrow(OpeningBalanceNotDraftError);
    expect(() => document.reviseDraft({ balanceDate, lines: [{ inventoryItemId: "item-1", quantity: 1, unitCost: 1 }] })).toThrow(OpeningBalanceNotDraftError);
  });

  it("reverses only a posted document and requires a reason", () => {
    const document = draft();
    expect(() => document.reverse("user-3", "غلط")).toThrow(OpeningBalanceNotPostedError);
    document.post("user-2");
    expect(() => document.reverse("user-3", "   ")).toThrow(OpeningBalanceReversalReasonRequiredError);
    document.reverse("user-3", " كمية غلط ");
    expect(document.status).toBe("REVERSED");
    expect(document.isEffective).toBe(false);
    expect(document.reversalReason).toBe("كمية غلط");
    expect(() => document.reverse("user-3", "تاني")).toThrow(OpeningBalanceNotPostedError);
  });

  it("links each line to its stock movements", () => {
    const document = draft();
    const [first] = document.lines;
    document.assignMovement(first.id, "movement-1");
    document.assignReversalMovement(first.id, "movement-2");
    expect(document.lines[0].movementId).toBe("movement-1");
    expect(document.lines[0].reversalMovementId).toBe("movement-2");
  });
});
