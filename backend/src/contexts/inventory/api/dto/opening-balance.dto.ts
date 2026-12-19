import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { BranchListQueryDto } from "../../../../shared/http/list-query.dto";
import { OPENING_BALANCE_STATUSES, type OpeningBalanceStatus } from "../../domain/opening-balance.aggregate";

export const MAX_OPENING_BALANCE_LINES = 5000;

export class OpeningBalanceLineDto {
  @IsUUID() inventoryItemId!: string;
  @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) quantity!: number;
  @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) unitCost!: number;
}

export class ReviseOpeningBalanceDto {
  @IsDateString() balanceDate!: string;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_OPENING_BALANCE_LINES)
  @ValidateNested({ each: true })
  @Type(() => OpeningBalanceLineDto)
  lines!: OpeningBalanceLineDto[];
}

export class CreateOpeningBalanceDto extends ReviseOpeningBalanceDto {
  @IsUUID() branchId!: string;
}

export class ReverseOpeningBalanceDto {
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}

export class ListOpeningBalancesQueryDto extends BranchListQueryDto {
  @IsOptional() @IsIn(OPENING_BALANCE_STATUSES) status?: OpeningBalanceStatus;
}

export class OpeningBalanceBranchQueryDto {
  @IsUUID() branchId!: string;
}
