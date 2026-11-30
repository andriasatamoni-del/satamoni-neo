import { IsNumber, IsOptional, IsString, IsUUID, Min } from "class-validator";

export class AddVariantDto {
  @IsString()
  label!: string;

  @IsNumber()
  @Min(0)
  price!: number;

  @IsNumber() @Min(0) talabatPrice!: number;

  @IsOptional() @IsUUID() recipeId?: string;
}
