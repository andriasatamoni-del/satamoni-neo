import { IsDateString, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from "class-validator";

export class RegisterFixedAssetDto {
  @IsOptional() @IsUUID() companyId?: string;
  @IsString() @MinLength(2) @MaxLength(150) name!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsUUID() assetAccountId!: string;
  @IsDateString() acquisitionDate!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) cost!: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) salvageValue?: number;
  @IsInt() @Min(1) @Max(600) usefulLifeMonths!: number;
  @IsOptional() @IsDateString() depreciationStart?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) openingAccumulated?: number;
  /** الحساب اللي اتدفع منه (خزنة/بنك/مورد). من غيره الأصل بيتسجّل من غير قيد (موجود في الأرصدة الافتتاحية) */
  @IsOptional() @IsUUID() paymentAccountId?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class DisposeFixedAssetDto {
  @IsOptional() @IsUUID() companyId?: string;
  @IsDateString() disposalDate!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) proceeds!: number;
  @IsOptional() @IsUUID() proceedsAccountId?: string;
}

export class DepreciationRunDto {
  @IsOptional() @IsUUID() companyId?: string;
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: "الشهر لازم يكون بالشكل YYYY-MM" }) period!: string;
}
