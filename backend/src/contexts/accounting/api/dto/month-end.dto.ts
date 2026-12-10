import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const PERIOD_MSG = { message: "الشهر لازم يكون بالشكل YYYY-MM" };

export class CompanyDto {
  @IsOptional() @IsUUID() companyId?: string;
}

export class SaveRecurringEntryDto extends CompanyDto {
  @IsString() @MaxLength(150) name!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsUUID() debitAccountId!: string;
  @IsUUID() creditAccountId!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) amount!: number;
  @IsOptional() @IsBoolean() variableAmount?: boolean;
  @IsInt() @Min(1) @Max(28) dayOfMonth!: number;
  @Matches(PERIOD, PERIOD_MSG) startPeriod!: string;
  @IsOptional() @Matches(PERIOD, PERIOD_MSG) endPeriod?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class RecurringRunItemDto {
  @IsUUID() recurringId!: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) amount?: number;
}

export class RunRecurringDto extends CompanyDto {
  @Matches(PERIOD, PERIOD_MSG) period!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => RecurringRunItemDto) items!: RecurringRunItemDto[];
}

export class SaveCustodyHolderDto extends CompanyDto {
  @IsString() @MaxLength(150) name!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsUUID() accountId!: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class CustodyLineDto {
  @IsUUID() accountId!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) amount!: number;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
}

export class RecordCustodyDto extends CompanyDto {
  @IsIn(["ISSUE", "SETTLE", "RETURN"]) kind!: "ISSUE" | "SETTLE" | "RETURN";
  @IsDateString() date!: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) amount?: number;
  @IsOptional() @IsUUID() cashAccountId?: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => CustodyLineDto) lines?: CustodyLineDto[];
}

export class VoidWithReasonDto extends CompanyDto {
  @IsString() @MaxLength(300) reason!: string;
}

export class StatementLineDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "التاريخ لازم يكون YYYY-MM-DD" }) date!: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsOptional() @IsString() @MaxLength(100) reference?: string;
  @IsNumber({ maxDecimalPlaces: 2 }) amount!: number;
}

export class ImportStatementDto extends CompanyDto {
  @IsUUID() accountId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5000) @ValidateNested({ each: true }) @Type(() => StatementLineDto) lines!: StatementLineDto[];
}

export class StatementBalanceDto extends CompanyDto {
  @IsUUID() accountId!: string;
  @Matches(PERIOD, PERIOD_MSG) period!: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) balance?: number | null;
}

export class AutoMatchDto extends CompanyDto {
  @IsUUID() accountId!: string;
  @Matches(PERIOD, PERIOD_MSG) period!: string;
}

export class MatchStatementLineDto extends CompanyDto {
  @IsUUID() journalLineId!: string;
}

export class PostStatementLineDto extends CompanyDto {
  @IsUUID() counterAccountId!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
}

export class CreateAmortizationDto extends CompanyDto {
  @IsIn(["PREPAID", "ACCRUED"]) kind!: "PREPAID" | "ACCRUED";
  @IsString() @MaxLength(150) name!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsUUID() expenseAccountId!: string;
  @IsUUID() balanceAccountId!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) totalAmount!: number;
  @Matches(PERIOD, PERIOD_MSG) startPeriod!: string;
  @IsInt() @Min(1) @Max(120) months!: number;
  @IsOptional() @IsUUID() paymentAccountId?: string;
  @IsOptional() @IsDateString() paymentDate?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class AmortizationRunDto extends CompanyDto {
  @Matches(PERIOD, PERIOD_MSG) period!: string;
}

export class SettleAccrualDto extends CompanyDto {
  @IsDateString() date!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) amountPaid!: number;
  @IsUUID() paymentAccountId!: string;
}
