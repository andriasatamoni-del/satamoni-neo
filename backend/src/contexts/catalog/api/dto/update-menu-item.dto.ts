import { IsArray, IsBoolean, IsOptional, IsString, IsUUID, MaxLength } from "class-validator";

export class UpdateMenuItemDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsUUID() categoryId?: string | null;
  @IsOptional() @IsString() description?: string | null;
  @IsOptional() @IsString() imageUrl?: string | null;
  @IsOptional() @IsBoolean() isBest?: boolean;
  @IsOptional() @IsBoolean() isActive?: boolean;
  // للإضافات: الأقسام اللي تظهر معاها (فاضية = الكل) والحجم (null = كل الأحجام)
  @IsOptional() @IsArray() @IsUUID("all", { each: true }) addonCategoryIds?: string[];
  @IsOptional() @IsString() @MaxLength(50) addonSizeLabel?: string | null;
}
