import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, MaxLength } from "class-validator";
import { ACCOUNT_TYPES } from "../../domain/account.aggregate";

export class RegisterAccountDto {
  @IsString()
  code!: string;

  @IsString()
  name!: string;

  @IsIn(ACCOUNT_TYPES)
  accountType!: string;

  @IsOptional() @IsUUID() parentAccountId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsBoolean() isSystemAccount?: boolean;
  @IsOptional() @IsUUID() companyId?: string;
  @IsOptional() @IsString() @MaxLength(200) nameEn?: string;
  @IsOptional() @IsBoolean() isPostable?: boolean;
  @IsOptional() @IsIn(["DEBIT", "CREDIT"]) normalBalance?: "DEBIT" | "CREDIT";
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @IsOptional() @IsString() @MaxLength(500) increasesWhen?: string;
  @IsOptional() @IsString() @MaxLength(500) decreasesWhen?: string;
  @IsOptional() @IsString() @MaxLength(1000) example?: string;
}
