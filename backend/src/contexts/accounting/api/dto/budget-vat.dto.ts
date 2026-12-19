import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from "class-validator";

export class BudgetLineDto {
  @IsUUID() accountId!: string;
  @IsArray() @ArrayMinSize(12) @ArrayMaxSize(12) @IsNumber({ maxDecimalPlaces: 2 }, { each: true }) @Min(0, { each: true }) months!: number[];
}

export class SaveBudgetDto {
  @IsOptional() @IsUUID() companyId?: string;
  @IsInt() @Min(2000) @Max(2100) year!: number;
  /** من غيره = موازنة عامة على مستوى الشركة */
  @IsOptional() @IsUUID() branchId?: string;
  @IsArray() @ArrayMaxSize(1000) @ValidateNested({ each: true }) @Type(() => BudgetLineDto) lines!: BudgetLineDto[];
}

export class RegisterVatDocumentDto {
  @IsOptional() @IsUUID() companyId?: string;
  @IsIn(["SALE", "PURCHASE", "PAYMENT"]) kind!: "SALE" | "PURCHASE" | "PAYMENT";
  @IsDateString() date!: string;
  /** للسداد بس: الشهر اللي بيتسدد عنه */
  @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: "الشهر لازم يكون بالشكل YYYY-MM" }) period?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsString() @MaxLength(100) documentNumber?: string;
  @IsOptional() @IsString() @MaxLength(150) partyName?: string;
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) netAmount?: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) vatAmount!: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) rate?: number;
  /** بيع: حساب الإيراد (افتراضي إيراد المبيعات). شراء: الحساب المقابل (افتراضي رصيد المورد). سداد: الخزنة/البنك */
  @IsOptional() @IsUUID() counterAccountId?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class VoidVatDocumentDto {
  @IsOptional() @IsUUID() companyId?: string;
  @IsString() @MaxLength(300) reason!: string;
}
