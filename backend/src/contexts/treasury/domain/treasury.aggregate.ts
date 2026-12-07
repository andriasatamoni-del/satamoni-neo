import { randomUUID } from "node:crypto";
import { TreasuryBranchRequiredError, UnknownTreasuryKindError } from "./errors";

export const TREASURY_KINDS = ["MAIN", "BANK"] as const;
export type TreasuryKind = (typeof TREASURY_KINDS)[number];

export interface TreasuryProps {
  name: string;
  kind: TreasuryKind;
  branchId: string | null;
  accountId: string;
  createdAt: Date;
  companyId: string | null;
}

export class Treasury {
  private constructor(
    public readonly id: string,
    private props: TreasuryProps
  ) {}

  static register(input: { name: string; kind: string; branchId?: string | null; accountId: string; companyId?: string | null }): Treasury {
    if (!TREASURY_KINDS.includes(input.kind as TreasuryKind)) throw new UnknownTreasuryKindError(input.kind);
    if (input.kind === "MAIN" && !input.branchId) throw new TreasuryBranchRequiredError();

    return new Treasury(randomUUID(), {
      name: input.name.trim(),
      kind: input.kind as TreasuryKind,
      branchId: input.branchId ?? null,
      accountId: input.accountId,
      createdAt: new Date(),
      companyId: input.companyId ?? null,
    });
  }

  static reconstitute(id: string, props: TreasuryProps): Treasury {
    return new Treasury(id, props);
  }

  get name(): string { return this.props.name; }
  get kind(): TreasuryKind { return this.props.kind; }
  get branchId(): string | null { return this.props.branchId; }
  get accountId(): string { return this.props.accountId; }
  get createdAt(): Date { return this.props.createdAt; }
  get companyId(): string | null { return this.props.companyId; }
}
