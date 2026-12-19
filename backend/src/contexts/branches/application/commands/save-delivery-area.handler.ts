import { Inject, Injectable } from "@nestjs/common";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { DeliveryArea } from "../../domain/delivery-area.aggregate";
import { BranchNotFoundError, DeliveryAreaNameTakenError, DeliveryAreaNotFoundError } from "../../domain/errors";
import { BRANCH_REPOSITORY, type BranchRepositoryPort } from "../../domain/ports/branch-repository.port";
import { DELIVERY_AREA_REPOSITORY, type DeliveryAreaRepositoryPort } from "../../domain/ports/delivery-area-repository.port";

export interface DeliveryAreaInput {
  name?: string;
  branchId?: string | null;
  deliveryFee?: number;
  isActive?: boolean;
}

@Injectable()
export class SaveDeliveryAreaHandler {
  constructor(
    @Inject(DELIVERY_AREA_REPOSITORY) private readonly areas: DeliveryAreaRepositoryPort,
    @Inject(BRANCH_REPOSITORY) private readonly branches: BranchRepositoryPort,
    private readonly tx: TransactionService
  ) {}

  register(input: DeliveryAreaInput & { name: string }): Promise<DeliveryArea> {
    return this.tx.run(async () => {
      await this.assertBranchExists(input.branchId);
      const area = DeliveryArea.register(input);
      await this.assertNameFree(area.name, area.id);
      await this.areas.save(area);
      return area;
    });
  }

  update(areaId: string, input: DeliveryAreaInput): Promise<DeliveryArea> {
    return this.tx.run(async () => {
      const area = await this.areas.findById(areaId);
      if (!area) throw new DeliveryAreaNotFoundError();
      await this.assertBranchExists(input.branchId);
      area.update(input);
      await this.assertNameFree(area.name, area.id);
      await this.areas.save(area);
      return area;
    });
  }

  private async assertBranchExists(branchId: string | null | undefined): Promise<void> {
    if (!branchId) return;
    if (!(await this.branches.findById(branchId))) throw new BranchNotFoundError();
  }

  private async assertNameFree(name: string, areaId: string): Promise<void> {
    await this.tx.advisoryLock(`delivery-area-name:${name.toLowerCase()}`);
    const existing = await this.areas.findByName(name);
    if (existing && existing.id !== areaId) throw new DeliveryAreaNameTakenError(name);
  }
}
