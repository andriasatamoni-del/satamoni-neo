import type { DeliveryArea } from "../delivery-area.aggregate";

export interface DeliveryAreaRepositoryPort {
  save(area: DeliveryArea): Promise<void>;
  findById(id: string): Promise<DeliveryArea | null>;
  findByName(name: string): Promise<DeliveryArea | null>;
  list(): Promise<DeliveryArea[]>;
}

export const DELIVERY_AREA_REPOSITORY = Symbol("DELIVERY_AREA_REPOSITORY");
