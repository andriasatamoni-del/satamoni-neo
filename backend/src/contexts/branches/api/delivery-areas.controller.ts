import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post, UseFilters, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../../identity-access/api/guards/jwt-auth.guard";
import { PermissionsGuard } from "../../identity-access/api/guards/permissions.guard";
import { RequirePermission } from "../../identity-access/api/guards/require-permission.decorator";
import { PERMISSION } from "../../identity-access/domain/permission";
import { SaveDeliveryAreaHandler } from "../application/commands/save-delivery-area.handler";
import type { DeliveryArea } from "../domain/delivery-area.aggregate";
import { DELIVERY_AREA_REPOSITORY, type DeliveryAreaRepositoryPort } from "../domain/ports/delivery-area-repository.port";
import { RegisterDeliveryAreaDto, UpdateDeliveryAreaDto } from "./dto/delivery-area.dto";
import { BranchesDomainErrorFilter } from "./filters/domain-error.filter";

@Controller("delivery-areas")
@UseGuards(JwtAuthGuard, PermissionsGuard)
@UseFilters(BranchesDomainErrorFilter)
export class DeliveryAreasController {
  constructor(
    private readonly saveArea: SaveDeliveryAreaHandler,
    @Inject(DELIVERY_AREA_REPOSITORY) private readonly areas: DeliveryAreaRepositoryPort
  ) {}

  @Get()
  @RequirePermission(PERMISSION.DELIVERY_AREAS_MANAGE, PERMISSION.ORDERS_CALLCENTER_CREATE, PERMISSION.ORDERS_CREATE)
  async list() {
    return (await this.areas.list()).map(toPublicDeliveryArea);
  }

  @Post()
  @RequirePermission(PERMISSION.DELIVERY_AREAS_MANAGE)
  async create(@Body() dto: RegisterDeliveryAreaDto) {
    return toPublicDeliveryArea(await this.saveArea.register(dto));
  }

  @Patch(":id")
  @RequirePermission(PERMISSION.DELIVERY_AREAS_MANAGE)
  async update(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateDeliveryAreaDto) {
    return toPublicDeliveryArea(await this.saveArea.update(id, dto));
  }
}

function toPublicDeliveryArea(area: DeliveryArea) {
  return { id: area.id, name: area.name, branchId: area.branchId, deliveryFee: area.deliveryFee, isActive: area.isActive };
}
