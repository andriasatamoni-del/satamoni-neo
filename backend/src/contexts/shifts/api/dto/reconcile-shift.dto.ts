import { IsIn, IsNumber, IsOptional, IsString, MaxLength, Min } from "class-validator";
import { SHORTAGE_RESOLUTIONS, type ShortageResolution } from "../../domain/cashier-shift.aggregate";

export class ReconcileShiftDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  shortageAmount!: number;

  @IsOptional()
  @IsIn(SHORTAGE_RESOLUTIONS)
  shortageResolution?: ShortageResolution;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  purchaseDescription?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
