import { Type } from "class-transformer";
import { MENU_ITEM_KINDS, type MenuItemKind } from "../../domain/menu-item.aggregate";
import { IsArray, IsBoolean, IsIn, IsNumber, IsOptional, IsString, IsUUID, Min, ValidateNested } from "class-validator";

export class VariantInputDto {
  @IsString()
  label!: string;

  @IsNumber()
  @Min(0)
  price!: number;

  @IsNumber() @Min(0) talabatPrice!: number;

  @IsOptional() @IsUUID() recipeId?: string;
}

export class RegisterMenuItemDto {
  @IsOptional() @IsIn(MENU_ITEM_KINDS) kind?: MenuItemKind;
  @IsOptional() @IsUUID() categoryId?: string;

  @IsString()
  name!: string;

  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() imageUrl?: string;
  @IsOptional() @IsBoolean() isBest?: boolean;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => VariantInputDto)
  variants?: VariantInputDto[];
}
