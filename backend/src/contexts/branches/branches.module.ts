import { Module } from "@nestjs/common";
import { IdentityAccessModule } from "../identity-access/identity-access.module";
import { BRANCH_REPOSITORY } from "./domain/ports/branch-repository.port";
import { BranchRepository } from "./infrastructure/persistence/branch.repository";
import { RegisterBranchHandler } from "./application/commands/register-branch.handler";
import { UpdateBranchHandler } from "./application/commands/update-branch.handler";
import { ListBranchesHandler } from "./application/queries/list-branches.handler";
import { BranchesController } from "./api/branches.controller";
import { DeliveryAreasController } from "./api/delivery-areas.controller";
import { DELIVERY_AREA_REPOSITORY } from "./domain/ports/delivery-area-repository.port";
import { DeliveryAreaRepository } from "./infrastructure/persistence/delivery-area.repository";
import { SaveDeliveryAreaHandler } from "./application/commands/save-delivery-area.handler";

@Module({
  imports: [IdentityAccessModule],
  controllers: [BranchesController, DeliveryAreasController],
  providers: [
    { provide: BRANCH_REPOSITORY, useClass: BranchRepository },
    RegisterBranchHandler,
    UpdateBranchHandler,
    ListBranchesHandler,
    { provide: DELIVERY_AREA_REPOSITORY, useClass: DeliveryAreaRepository },
    SaveDeliveryAreaHandler,
  ],
  exports: [BRANCH_REPOSITORY, DELIVERY_AREA_REPOSITORY],
})
export class BranchesModule {}
