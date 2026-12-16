import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsIn, IsNumber, IsOptional, IsPositive, IsString, IsUUID, Min, MinLength, ValidateNested } from "class-validator";
import { CASH_DRAWER_ENTRY_TYPES } from "../../domain/cash-drawer-entry.aggregate";

export class CashDrawerEntryLineDto {
  @IsString() @MinLength(1) description!: string;
  @IsOptional() @IsUUID() inventoryItemId?: string;
  @IsOptional() @IsString() unit?: string;
  @IsNumber() @IsPositive() quantity!: number;
  @IsNumber() @Min(0) unitPrice!: number;
}

// مصروف/مشترى من درج الشيفت: يا إما مبلغ وبيان، يا إما فاتورة ببنود (المبلغ = مجموعها)
export class RegisterCashDrawerEntryDto {
  @IsIn(CASH_DRAWER_ENTRY_TYPES)
  entryType!: string;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  amount?: number;

  @IsOptional()
  @IsString()
  label?: string;

  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsString() vendorName?: string;
  @IsOptional() @IsString() invoiceNumber?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CashDrawerEntryLineDto)
  items?: CashDrawerEntryLineDto[];
}
