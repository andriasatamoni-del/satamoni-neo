import { IsBoolean, IsOptional, IsString, MaxLength } from "class-validator";

export class UpdateAccountDto {
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsOptional() @IsString() @MaxLength(200) nameEn?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @IsOptional() @IsString() @MaxLength(500) increasesWhen?: string;
  @IsOptional() @IsString() @MaxLength(500) decreasesWhen?: string;
  @IsOptional() @IsString() @MaxLength(1000) example?: string;
}
