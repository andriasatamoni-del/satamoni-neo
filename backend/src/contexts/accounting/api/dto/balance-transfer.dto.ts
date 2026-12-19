import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsOptional, IsUUID, ValidateNested } from "class-validator";

export class BalanceTransferMappingDto {
  @IsUUID() fromAccountId!: string;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsUUID() toAccountId!: string;
}

export class ExecuteBalanceTransferDto {
  @IsUUID() companyId!: string;
  @IsDateString() entryDate!: string;
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => BalanceTransferMappingDto) mappings!: BalanceTransferMappingDto[];
  @IsOptional() @IsBoolean() switchPostingRoles?: boolean;
  @IsOptional() @IsBoolean() deactivateLegacy?: boolean;
}
