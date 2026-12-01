import { randomUUID } from "node:crypto";
import {
  DuplicateOpeningBalanceItemError,
  EmptyOpeningBalanceError,
  InvalidOpeningBalanceLineError,
  OpeningBalanceNotDraftError,
  OpeningBalanceNotPostedError,
  OpeningBalanceReversalReasonRequiredError,
} from "./errors";

export const OPENING_BALANCE_STATUSES = ["DRAFT", "POSTED", "REVERSED"] as const;
export type OpeningBalanceStatus = (typeof OPENING_BALANCE_STATUSES)[number];

export interface OpeningBalanceLineInput {
  inventoryItemId: string;
  quantity: number;
  unitCost: number;
}

export interface OpeningBalanceLine {
  id: string;
  inventoryItemId: string;
  quantity: number;
  unitCost: number;
  totalValue: number;
  movementId: string | null;
  reversalMovementId: string | null;
}

export interface OpeningBalanceProps {
  branchId: string;
  balanceDate: Date;
  status: OpeningBalanceStatus;
  notes: string | null;
  lines: OpeningBalanceLine[];
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  postedBy: string | null;
  postedAt: Date | null;
  reversedBy: string | null;
  reversedAt: Date | null;
  reversalReason: string | null;
}

export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function buildLines(inputs: OpeningBalanceLineInput[]): OpeningBalanceLine[] {
  if (inputs.length === 0) throw new EmptyOpeningBalanceError();
  const seen = new Set<string>();
  return inputs.map((input) => {
    if (!Number.isFinite(input.quantity) || input.quantity < 0) throw new InvalidOpeningBalanceLineError("quantity");
    if (!Number.isFinite(input.unitCost) || input.unitCost < 0) throw new InvalidOpeningBalanceLineError("unitCost");
    if (seen.has(input.inventoryItemId)) throw new DuplicateOpeningBalanceItemError();
    seen.add(input.inventoryItemId);
    return {
      id: randomUUID(),
      inventoryItemId: input.inventoryItemId,
      quantity: input.quantity,
      unitCost: input.unitCost,
      totalValue: input.quantity * input.unitCost,
      movementId: null,
      reversalMovementId: null,
    };
  });
}

export class OpeningBalance {
  private constructor(
    public readonly id: string,
    private props: OpeningBalanceProps
  ) {}

  static draft(input: {
    branchId: string;
    balanceDate: Date;
    notes?: string | null;
    lines: OpeningBalanceLineInput[];
    createdBy?: string | null;
  }): OpeningBalance {
    const now = new Date();
    return new OpeningBalance(randomUUID(), {
      branchId: input.branchId,
      balanceDate: input.balanceDate,
      status: "DRAFT",
      notes: input.notes?.trim() || null,
      lines: buildLines(input.lines),
      createdBy: input.createdBy ?? null,
      createdAt: now,
      updatedAt: now,
      postedBy: null,
      postedAt: null,
      reversedBy: null,
      reversedAt: null,
      reversalReason: null,
    });
  }

  static reconstitute(id: string, props: OpeningBalanceProps): OpeningBalance {
    return new OpeningBalance(id, props);
  }

  reviseDraft(input: { balanceDate: Date; notes?: string | null; lines: OpeningBalanceLineInput[] }): void {
    this.assertDraft();
    this.props.balanceDate = input.balanceDate;
    this.props.notes = input.notes?.trim() || null;
    this.props.lines = buildLines(input.lines);
    this.props.updatedAt = new Date();
  }

  assertDraft(): void {
    if (this.props.status !== "DRAFT") throw new OpeningBalanceNotDraftError();
  }

  post(by: string | null): void {
    this.assertDraft();
    if (this.props.lines.length === 0) throw new EmptyOpeningBalanceError();
    this.props.status = "POSTED";
    this.props.postedBy = by;
    this.props.postedAt = new Date();
    this.props.updatedAt = this.props.postedAt;
  }

  reverse(by: string | null, reason: string): void {
    if (this.props.status !== "POSTED") throw new OpeningBalanceNotPostedError();
    const trimmed = reason.trim();
    if (!trimmed) throw new OpeningBalanceReversalReasonRequiredError();
    this.props.status = "REVERSED";
    this.props.reversedBy = by;
    this.props.reversedAt = new Date();
    this.props.reversalReason = trimmed;
    this.props.updatedAt = this.props.reversedAt;
  }

  assignMovement(lineId: string, movementId: string): void {
    this.lineById(lineId).movementId = movementId;
  }

  assignReversalMovement(lineId: string, movementId: string): void {
    this.lineById(lineId).reversalMovementId = movementId;
  }

  private lineById(lineId: string): OpeningBalanceLine {
    const line = this.props.lines.find((l) => l.id === lineId);
    if (!line) throw new Error(`opening balance line ${lineId} not found`);
    return line;
  }

  get branchId(): string { return this.props.branchId; }
  get balanceDate(): Date { return this.props.balanceDate; }
  get status(): OpeningBalanceStatus { return this.props.status; }
  get notes(): string | null { return this.props.notes; }
  get lines(): readonly OpeningBalanceLine[] { return this.props.lines; }
  get createdBy(): string | null { return this.props.createdBy; }
  get createdAt(): Date { return this.props.createdAt; }
  get updatedAt(): Date { return this.props.updatedAt; }
  get postedBy(): string | null { return this.props.postedBy; }
  get postedAt(): Date | null { return this.props.postedAt; }
  get reversedBy(): string | null { return this.props.reversedBy; }
  get reversedAt(): Date | null { return this.props.reversedAt; }
  get reversalReason(): string | null { return this.props.reversalReason; }
  get isEffective(): boolean { return this.props.status === "POSTED"; }
  get totalValue(): number { return roundMoney(this.props.lines.reduce((sum, l) => sum + l.totalValue, 0)); }
}
