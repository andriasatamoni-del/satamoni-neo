import { DeliveryArea } from "../../../src/contexts/branches/domain/delivery-area.aggregate";
import { DeliveryAreaNameRequiredError, InvalidDeliveryFeeError } from "../../../src/contexts/branches/domain/errors";

describe("DeliveryArea", () => {
  it("normalizes the name and rounds the fee", () => {
    const area = DeliveryArea.register({ name: "  سيدي   بشر ", branchId: "branch-1", deliveryFee: 10.005 });
    expect(area.name).toBe("سيدي بشر");
    expect(area.deliveryFee).toBe(10.01);
    expect(area.isActive).toBe(true);
  });

  it("defaults to no branch and a free delivery", () => {
    const area = DeliveryArea.register({ name: "كليوباترا" });
    expect(area.branchId).toBeNull();
    expect(area.deliveryFee).toBe(0);
  });

  it("rejects a blank name and a negative fee", () => {
    expect(() => DeliveryArea.register({ name: "  " })).toThrow(DeliveryAreaNameRequiredError);
    expect(() => DeliveryArea.register({ name: "لوران", deliveryFee: -5 })).toThrow(InvalidDeliveryFeeError);
  });

  it("updates only the given fields and can unassign the branch", () => {
    const area = DeliveryArea.register({ name: "لوران", branchId: "branch-1", deliveryFee: 10 });
    area.update({ branchId: null, isActive: false });
    expect(area).toMatchObject({ name: "لوران", branchId: null, deliveryFee: 10, isActive: false });
    expect(() => area.update({ deliveryFee: Number.NaN })).toThrow(InvalidDeliveryFeeError);
  });
});
