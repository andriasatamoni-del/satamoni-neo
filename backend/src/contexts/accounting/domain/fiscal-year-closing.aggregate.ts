import { randomUUID } from "node:crypto";

export interface FiscalYearClosingProps {
  year: number;
  netIncome: number;
  closedBy: string | null;
  closedAt: Date;
  journalEntryId: string;
  companyId: string;
}

export class FiscalYearClosing {
  private constructor(
    public readonly id: string,
    private props: FiscalYearClosingProps
  ) {}

  static register(input: { year: number; netIncome: number; closedBy?: string | null; journalEntryId: string; companyId: string }): FiscalYearClosing {
    return new FiscalYearClosing(randomUUID(), {
      year: input.year,
      netIncome: input.netIncome,
      closedBy: input.closedBy ?? null,
      closedAt: new Date(),
      journalEntryId: input.journalEntryId,
      companyId: input.companyId,
    });
  }

  static reconstitute(id: string, props: FiscalYearClosingProps): FiscalYearClosing {
    return new FiscalYearClosing(id, props);
  }

  get year(): number { return this.props.year; }
  get netIncome(): number { return this.props.netIncome; }
  get closedBy(): string | null { return this.props.closedBy; }
  get closedAt(): Date { return this.props.closedAt; }
  get journalEntryId(): string { return this.props.journalEntryId; }
  get companyId(): string { return this.props.companyId; }
}
