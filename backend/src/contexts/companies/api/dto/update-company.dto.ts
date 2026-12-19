import { IsBoolean, IsNumber, IsOptional, IsString, Max, Min, MinLength } from "class-validator";

export class UpdateCompanyDto {
  @IsOptional() @IsString() @MinLength(1) name?: string;
  @IsOptional() @IsString() nameEn?: string | null;
  @IsOptional() @IsString() legalName?: string | null;
  @IsOptional() @IsString() taxRegistrationNumber?: string | null;
  @IsOptional() @IsString() commercialRegister?: string | null;
  @IsOptional() @IsString() taxOffice?: string | null;
  @IsOptional() @IsString() address?: string | null;
  @IsOptional() @IsString() phone?: string | null;
  @IsOptional() @IsBoolean() vatRegistered?: boolean;
  @IsOptional() @IsNumber() @Min(0) @Max(100) defaultIntercompanyMarkupPct?: number;
}
