import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, MaxLength, Min } from "class-validator";
import { CompanyDto } from "./month-end.dto";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MSG = { message: "التاريخ لازم يكون YYYY-MM-DD" };

export class SaveCostCenterDto extends CompanyDto {
  @IsString() @MaxLength(30) code!: string;
  @IsString() @MaxLength(150) name!: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  /** null = فك الربط بالفرع */
  @IsOptional() @IsUUID() branchId?: string | null;
}

export class RegisterWithholdingDto extends CompanyDto {
  @IsIn(["WITHHELD_FROM_SUPPLIER", "WITHHELD_BY_CUSTOMER", "PAYMENT"]) kind!: "WITHHELD_FROM_SUPPLIER" | "WITHHELD_BY_CUSTOMER" | "PAYMENT";
  @Matches(DATE, DATE_MSG) date!: string;
  @IsOptional() @Matches(/^\d{4}-Q[1-4]$/, { message: "الربع لازم يكون بالشكل YYYY-Q1" }) quarter?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsString() @MaxLength(100) documentNumber?: string;
  @IsOptional() @IsString() @MaxLength(200) partyName?: string;
  @IsOptional() @IsString() @MaxLength(50) taxRegistrationNumber?: string;
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @IsNumber() @Min(0) baseAmount?: number;
  @IsOptional() @IsNumber() @Min(0) rate?: number;
  @IsNumber() taxAmount!: number;
  @IsOptional() @IsUUID() counterAccountId?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class SaveCreditCustomerDto extends CompanyDto {
  @IsString() @MaxLength(200) name!: string;
  @IsOptional() @IsString() @MaxLength(50) phone?: string;
  @IsOptional() @IsString() @MaxLength(50) taxRegistrationNumber?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsNumber() @Min(0) creditLimit?: number | null;
  @IsOptional() @IsInt() @Min(0) paymentTermsDays?: number;
  @IsOptional() @IsUUID() accountId?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class CreditDocumentDto extends CompanyDto {
  @IsUUID() customerId!: string;
  @IsIn(["INVOICE", "RECEIPT", "CREDIT_NOTE"]) kind!: "INVOICE" | "RECEIPT" | "CREDIT_NOTE";
  @Matches(DATE, DATE_MSG) date!: string;
  @IsOptional() @Matches(DATE, DATE_MSG) dueDate?: string;
  @IsOptional() @IsString() @MaxLength(100) documentNumber?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsNumber() amount!: number;
  @IsOptional() @IsNumber() @Min(0) withholdingAmount?: number;
  @IsOptional() @IsNumber() @Min(0) withholdingRate?: number;
  @IsOptional() @IsUUID() counterAccountId?: string;
  @IsOptional() @IsUUID() costCenterId?: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsBoolean() allowOverLimit?: boolean;
}
