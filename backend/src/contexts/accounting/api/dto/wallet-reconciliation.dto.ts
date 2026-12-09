import { IsDateString, IsIn, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min } from "class-validator";
import { WALLET_CHANNELS, type WalletChannel } from "../../application/services/wallet-reconciliation.service";

export class WalletTransferDto {
  @IsUUID() companyId!: string;
  @IsIn(WALLET_CHANNELS) channel!: WalletChannel;
  @IsDateString() entryDate!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) amount!: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) fee?: number;
  @IsUUID() toAccountId!: string;
  @IsOptional() @IsString() @MaxLength(120) reference?: string;
}
