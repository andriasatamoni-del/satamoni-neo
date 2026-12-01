import { IsString, MaxLength } from "class-validator";

export class CancelOrderDto {
  @IsString()
  @MaxLength(300)
  reason!: string;
}
