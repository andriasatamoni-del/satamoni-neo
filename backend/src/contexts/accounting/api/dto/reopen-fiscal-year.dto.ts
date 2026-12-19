import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from "class-validator";

export class ReopenFiscalYearDto {
  @IsOptional() @IsUUID() companyId?: string;
  @IsString() @MinLength(3) @MaxLength(300) reason!: string;
}
