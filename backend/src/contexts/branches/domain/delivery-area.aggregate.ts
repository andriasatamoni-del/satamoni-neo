import { randomUUID } from "node:crypto";
import { DeliveryAreaNameRequiredError, InvalidDeliveryFeeError } from "./errors";

export interface DeliveryAreaProps {
  name: string;
  branchId: string | null;
  deliveryFee: number;
  isActive: boolean;
}

export class DeliveryArea {
  private constructor(
    public readonly id: string,
    private props: DeliveryAreaProps
  ) {}

  static register(input: { name: string; branchId?: string | null; deliveryFee?: number; isActive?: boolean }): DeliveryArea {
    return new DeliveryArea(randomUUID(), {
      name: validName(input.name),
      branchId: input.branchId ?? null,
      deliveryFee: validFee(input.deliveryFee ?? 0),
      isActive: input.isActive ?? true,
    });
  }

  static reconstitute(id: string, props: DeliveryAreaProps): DeliveryArea {
    return new DeliveryArea(id, props);
  }

  update(patch: { name?: string; branchId?: string | null; deliveryFee?: number; isActive?: boolean }): void {
    if (patch.name !== undefined) this.props.name = validName(patch.name);
    if (patch.branchId !== undefined) this.props.branchId = patch.branchId;
    if (patch.deliveryFee !== undefined) this.props.deliveryFee = validFee(patch.deliveryFee);
    if (patch.isActive !== undefined) this.props.isActive = patch.isActive;
  }

  get name(): string { return this.props.name; }
  get branchId(): string | null { return this.props.branchId; }
  get deliveryFee(): number { return this.props.deliveryFee; }
  get isActive(): boolean { return this.props.isActive; }
}

function validName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, " ");
  if (!trimmed) throw new DeliveryAreaNameRequiredError();
  return trimmed;
}

function validFee(fee: number): number {
  if (!Number.isFinite(fee) || fee < 0) throw new InvalidDeliveryFeeError();
  return Math.round(fee * 100) / 100;
}
