import { IsBoolean, IsIn, IsOptional, IsUUID } from "class-validator";
import { POSTING_ROLES, type PostingRole } from "../../domain/posting-role";

const ROLE_KEYS = POSTING_ROLES.map((r) => r.role);

export class SetPostingAccountDto {
  @IsUUID() companyId!: string;
  @IsIn(ROLE_KEYS) role!: PostingRole;
  @IsOptional() @IsUUID() branchId?: string;
  @IsUUID() accountId!: string;
}

export class ClearPostingAccountDto {
  @IsUUID() companyId!: string;
  @IsIn(ROLE_KEYS) role!: PostingRole;
  @IsOptional() @IsUUID() branchId?: string;
}

export class ApplyPostingDefaultsDto {
  @IsUUID() companyId!: string;
  @IsOptional() @IsBoolean() includeManual?: boolean;
}
