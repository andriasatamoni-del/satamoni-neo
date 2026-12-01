import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from "class-validator";
import { BranchListQueryDto } from "../../../../shared/http/list-query.dto";
import { ORDER_SOURCES, ORDER_TYPES } from "../../domain/order.aggregate";
import { TRACKING_STAGES, type TrackingStage } from "../../domain/order-tracking-stage";

export class OrderTrackingQueryDto extends BranchListQueryDto {
  @IsOptional()
  @IsIn(TRACKING_STAGES)
  stage?: TrackingStage;

  @IsOptional()
  @IsUUID()
  driverId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(36)
  orderNo?: string;

  @IsOptional()
  @IsIn(ORDER_TYPES)
  orderType?: string;

  @IsOptional()
  @IsIn(ORDER_SOURCES)
  source?: string;
}
