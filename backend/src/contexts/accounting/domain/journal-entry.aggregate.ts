import { randomUUID } from "node:crypto";
import {
  EmptyJournalEntryError,
  InvalidJournalEntryLineError,
  JournalEntryAlreadyReversedError,
  JournalEntryNotDraftError,
  JournalEntryNotPostedError,
  UnbalancedJournalEntryError,
} from "./errors";
import { businessDate } from "../../../shared/time/business-date";

export const JOURNAL_ENTRY_STATUSES = ["DRAFT", "POSTED", "REVERSED"] as const;
export type JournalEntryStatus = (typeof JOURNAL_ENTRY_STATUSES)[number];

export interface JournalEntryLine {
  id: string;
  accountId: string;
  debit: number;
  credit: number;
  description: string | null;
  referenceType: string | null;
  referenceId: string | null;
  costCenterId: string | null;
}

export interface JournalEntryProps {
  entryNumber: string | null;
  entryDate: Date;
  description: string | null;
  sourceType: string;
  sourceId: string | null;
  branchId: string | null;
  companyId: string | null;
  status: JournalEntryStatus;
  lines: JournalEntryLine[];
  createdBy: string | null;
  postedBy: string | null;
  postedAt: Date | null;
  reversedAt: Date | null;
  reversalOfEntryId: string | null;
  reversalReason: string | null;
  createdAt: Date;
}

export class JournalEntry {
  private constructor(
    public readonly id: string,
    private props: JournalEntryProps
  ) {}

  static register(input: {
    entryDate?: Date;
    description?: string | null;
    sourceType: string;
    sourceId?: string | null;
    branchId?: string | null;
    companyId?: string | null;
    lines: { accountId: string; debit: number; credit: number; description?: string | null; referenceType?: string | null; referenceId?: string | null; costCenterId?: string | null }[];
    createdBy?: string | null;
  }): JournalEntry {
    if (input.lines.length < 2) throw new EmptyJournalEntryError();

    let totalDebit = 0;
    let totalCredit = 0;
    const lines: JournalEntryLine[] = input.lines.map((l) => {
      const hasDebit = l.debit > 0;
      const hasCredit = l.credit > 0;
      if (hasDebit === hasCredit) throw new InvalidJournalEntryLineError();
      totalDebit += l.debit;
      totalCredit += l.credit;
      return {
        id: randomUUID(),
        accountId: l.accountId,
        debit: l.debit,
        credit: l.credit,
        description: l.description ?? null,
        referenceType: l.referenceType ?? null,
        referenceId: l.referenceId ?? null,
        costCenterId: l.costCenterId ?? null,
      };
    });
    if (Math.abs(totalDebit - totalCredit) > 0.0000001) throw new UnbalancedJournalEntryError(totalDebit, totalCredit);

    const isManual = input.sourceType === "manual";
    const now = new Date();
    return new JournalEntry(randomUUID(), {
      entryNumber: null,
      entryDate: input.entryDate ?? businessDate(now),
      description: input.description ?? null,
      sourceType: input.sourceType,
      sourceId: input.sourceId ?? null,
      branchId: input.branchId ?? null,
      companyId: input.companyId ?? null,
      status: isManual ? "DRAFT" : "POSTED",
      lines,
      createdBy: input.createdBy ?? null,
      postedBy: null,
      postedAt: isManual ? null : now,
      reversedAt: null,
      reversalOfEntryId: null,
      reversalReason: null,
      createdAt: now,
    });
  }

  static reconstitute(id: string, props: JournalEntryProps): JournalEntry {
    return new JournalEntry(id, props);
  }

  assignEntryNumber(entryNumber: string): void {
    this.props.entryNumber = entryNumber;
  }

  assignCompany(companyId: string): void {
    this.props.companyId = companyId;
  }

  post(input: { postedBy?: string | null }): void {
    if (this.props.status !== "DRAFT") throw new JournalEntryNotDraftError();
    this.props.status = "POSTED";
    this.props.postedBy = input.postedBy ?? null;
    this.props.postedAt = new Date();
  }

  reverse(input: { reversedBy?: string | null; reason?: string | null }): JournalEntry {
    if (this.props.status === "REVERSED") throw new JournalEntryAlreadyReversedError();
    if (this.props.status !== "POSTED") throw new JournalEntryNotPostedError();

    const now = new Date();
    const reversalLines = this.props.lines.map((l) => ({
      id: randomUUID(),
      accountId: l.accountId,
      debit: l.credit,
      credit: l.debit,
      description: l.description,
      referenceType: l.referenceType,
      referenceId: l.referenceId,
      costCenterId: l.costCenterId,
    }));

    this.props.status = "REVERSED";
    this.props.reversedAt = now;

    return new JournalEntry(randomUUID(), {
      entryNumber: null,
      entryDate: businessDate(now),
      description: `عكس القيد ${this.props.entryNumber ?? this.id}${input.reason ? ` - ${input.reason}` : ""}`,
      sourceType: "reversal",
      sourceId: this.id,
      branchId: this.props.branchId,
      companyId: this.props.companyId,
      status: "POSTED",
      lines: reversalLines,
      createdBy: input.reversedBy ?? null,
      postedBy: input.reversedBy ?? null,
      postedAt: now,
      reversedAt: null,
      reversalOfEntryId: this.id,
      reversalReason: input.reason ?? null,
      createdAt: now,
    });
  }

  get entryNumber(): string | null { return this.props.entryNumber; }
  get entryDate(): Date { return this.props.entryDate; }
  get description(): string | null { return this.props.description; }
  get sourceType(): string { return this.props.sourceType; }
  get sourceId(): string | null { return this.props.sourceId; }
  get branchId(): string | null { return this.props.branchId; }
  get companyId(): string | null { return this.props.companyId; }
  get status(): JournalEntryStatus { return this.props.status; }
  get lines(): readonly JournalEntryLine[] { return this.props.lines; }
  get createdBy(): string | null { return this.props.createdBy; }
  get postedBy(): string | null { return this.props.postedBy; }
  get postedAt(): Date | null { return this.props.postedAt; }
  get reversedAt(): Date | null { return this.props.reversedAt; }
  get reversalOfEntryId(): string | null { return this.props.reversalOfEntryId; }
  get reversalReason(): string | null { return this.props.reversalReason; }
  get createdAt(): Date { return this.props.createdAt; }
}
