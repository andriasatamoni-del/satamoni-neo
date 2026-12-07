import { randomUUID } from "node:crypto";
import { AccountCodeRequiredError, AccountNameRequiredError, UnknownAccountTypeError } from "./errors";

export const ACCOUNT_TYPES = ["ASSET", "LIABILITY", "EQUITY", "REVENUE", "COGS", "EXPENSE"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export type NormalBalance = "DEBIT" | "CREDIT";

export interface AccountProps {
  code: string;
  name: string;
  accountType: AccountType;
  parentAccountId: string | null;
  branchId: string | null;
  isActive: boolean;
  isSystemAccount: boolean;
  legacyAccountId: number | null;
  createdAt: Date;
  companyId: string | null;
  nameEn: string | null;
  normalBalance: NormalBalance | null;
  isPostable: boolean;
  /** Plain-language guide shown in the chart of accounts. */
  description: string | null;
  increasesWhen: string | null;
  decreasesWhen: string | null;
  example: string | null;
}

export interface AccountGuide {
  description?: string | null;
  increasesWhen?: string | null;
  decreasesWhen?: string | null;
  example?: string | null;
}

function cleanText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export class Account {
  private constructor(
    public readonly id: string,
    private props: AccountProps
  ) {}

  static register(input: {
    code: string;
    name: string;
    accountType: string;
    parentAccountId?: string | null;
    branchId?: string | null;
    isSystemAccount?: boolean;
    legacyAccountId?: number | null;
    companyId?: string | null;
    nameEn?: string | null;
    normalBalance?: NormalBalance | null;
    isPostable?: boolean;
  } & AccountGuide): Account {
    const code = input.code.trim();
    if (!code) throw new AccountCodeRequiredError();
    if (!ACCOUNT_TYPES.includes(input.accountType as AccountType)) throw new UnknownAccountTypeError(input.accountType);

    return new Account(randomUUID(), {
      code,
      name: input.name.trim(),
      accountType: input.accountType as AccountType,
      parentAccountId: input.parentAccountId ?? null,
      branchId: input.branchId ?? null,
      isActive: true,
      isSystemAccount: !!input.isSystemAccount,
      legacyAccountId: input.legacyAccountId ?? null,
      createdAt: new Date(),
      companyId: input.companyId ?? null,
      nameEn: input.nameEn ?? null,
      normalBalance: input.normalBalance ?? null,
      isPostable: input.isPostable ?? true,
      description: cleanText(input.description),
      increasesWhen: cleanText(input.increasesWhen),
      decreasesWhen: cleanText(input.decreasesWhen),
      example: cleanText(input.example),
    });
  }

  static reconstitute(id: string, props: AccountProps): Account {
    return new Account(id, props);
  }

  deactivate(): void { this.props.isActive = false; }
  activate(): void { this.props.isActive = true; }

  updateDetails(input: { name: string; accountType: string; parentAccountId?: string | null; branchId?: string | null; isActive?: boolean; isSystemAccount?: boolean }): void {
    if (!ACCOUNT_TYPES.includes(input.accountType as AccountType)) throw new UnknownAccountTypeError(input.accountType);
    this.props.name = input.name.trim();
    this.props.accountType = input.accountType as AccountType;
    if (input.parentAccountId !== undefined) this.props.parentAccountId = input.parentAccountId;
    if (input.branchId !== undefined) this.props.branchId = input.branchId;
    if (input.isActive !== undefined) this.props.isActive = input.isActive;
    if (input.isSystemAccount !== undefined) this.props.isSystemAccount = input.isSystemAccount;
  }

  /** Edits what the chart shows about an account; code, type and parent stay fixed so posted history keeps its meaning. */
  editProfile(input: { name?: string; nameEn?: string | null; isActive?: boolean } & AccountGuide): void {
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (!name) throw new AccountNameRequiredError();
      this.props.name = name;
    }
    if (input.nameEn !== undefined) this.props.nameEn = cleanText(input.nameEn);
    if (input.isActive !== undefined) this.props.isActive = input.isActive;
    if (input.description !== undefined) this.props.description = cleanText(input.description);
    if (input.increasesWhen !== undefined) this.props.increasesWhen = cleanText(input.increasesWhen);
    if (input.decreasesWhen !== undefined) this.props.decreasesWhen = cleanText(input.decreasesWhen);
    if (input.example !== undefined) this.props.example = cleanText(input.example);
  }

  get code(): string { return this.props.code; }
  get name(): string { return this.props.name; }
  get accountType(): AccountType { return this.props.accountType; }
  get parentAccountId(): string | null { return this.props.parentAccountId; }
  get branchId(): string | null { return this.props.branchId; }
  get isActive(): boolean { return this.props.isActive; }
  get isSystemAccount(): boolean { return this.props.isSystemAccount; }
  get legacyAccountId(): number | null { return this.props.legacyAccountId; }
  get createdAt(): Date { return this.props.createdAt; }
  get companyId(): string | null { return this.props.companyId; }
  get nameEn(): string | null { return this.props.nameEn; }
  get normalBalance(): NormalBalance | null { return this.props.normalBalance; }
  get isPostable(): boolean { return this.props.isPostable; }
  get description(): string | null { return this.props.description; }
  get increasesWhen(): string | null { return this.props.increasesWhen; }
  get decreasesWhen(): string | null { return this.props.decreasesWhen; }
  get example(): string | null { return this.props.example; }
}
