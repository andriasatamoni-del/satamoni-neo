import { IsBoolean, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateIf } from "class-validator";

export class RegisterDeliveryAreaDto {
  @IsString() @MaxLength(100) name!: string;
  @IsOptional() @ValidateIf((_, value) => value !== null) @IsUUID() branchId?: string | null;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) deliveryFee?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateDeliveryAreaDto {
  @IsOptional() @IsString() @MaxLength(100) name?: string;
  @IsOptional() @ValidateIf((_, value) => value !== null) @IsUUID() branchId?: string | null;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) deliveryFee?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
