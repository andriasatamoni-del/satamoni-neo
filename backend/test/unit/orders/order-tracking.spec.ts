import { GetOrderTrackingHandler } from "../../../src/contexts/orders/application/queries/get-order-tracking.handler";
import { isActiveStage, TRACKING_LATE_AFTER_MINUTES, trackingStageOf } from "../../../src/contexts/orders/domain/order-tracking-stage";
import type { OrderTrackingReaderPort, OrderTrackingResult } from "../../../src/contexts/orders/domain/ports/order-tracking-reader.port";

describe("trackingStageOf", () => {
  it.each([
    [{ status: "preparing", kitchenStatus: "NEW" }, "not_started"],
    [{ status: "preparing", kitchenStatus: "ACCEPTED" }, "preparing"],
    [{ status: "preparing", kitchenStatus: "PREPARING" }, "preparing"],
    [{ status: "preparing", kitchenStatus: "READY" }, "ready"],
    [{ status: "preparing", kitchenStatus: "READY", dispatchStatus: "ASSIGNED" }, "ready"],
    [{ status: "preparing", kitchenStatus: "READY", dispatchStatus: "OUT_FOR_DELIVERY" }, "on_the_way"],
    [{ status: "preparing", kitchenStatus: "READY", dispatchStatus: "DELIVERED" }, "on_the_way"],
    [{ status: "out_for_delivery", kitchenStatus: "READY" }, "on_the_way"],
    [{ status: "out_for_delivery", kitchenStatus: "NEW" }, "on_the_way"],
    [{ status: "completed", kitchenStatus: "READY", dispatchStatus: "DELIVERED" }, "collected"],
    [{ status: "completed", kitchenStatus: "NEW" }, "collected"],
    [{ status: "cancelled", kitchenStatus: "READY", dispatchStatus: "OUT_FOR_DELIVERY" }, "cancelled"],
  ])("%o -> %s", (order, stage) => {
    expect(trackingStageOf(order)).toBe(stage);
  });

  it("treats only collected and cancelled orders as closed", () => {
    expect(isActiveStage("ready")).toBe(true);
    expect(isActiveStage("on_the_way")).toBe(true);
    expect(isActiveStage("collected")).toBe(false);
    expect(isActiveStage("cancelled")).toBe(false);
  });
});

describe("GetOrderTrackingHandler", () => {
  const emptyResult: OrderTrackingResult = {
    orders: [],
    total: 0,
    totalValue: 0,
    counts: { not_started: 0, preparing: 0, ready: 0, on_the_way: 0, collected: 0, cancelled: 0, all: 0 },
    drivers: [],
  };
  const page = { limit: 50, offset: 0 };

  function handlerWithReader() {
    const reader = { track: jest.fn().mockResolvedValue(emptyResult) } as jest.Mocked<OrderTrackingReaderPort>;
    return { reader, handler: new GetOrderTrackingHandler(reader) };
  }

  afterEach(() => jest.useRealTimers());

  it("defaults to the current Cairo business day, not the UTC date", async () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-03-10T23:30:00Z"));
    const { reader, handler } = handlerWithReader();

    const result = await handler.execute({}, page);

    expect(reader.track).toHaveBeenCalledWith(expect.objectContaining({ from: "2026-03-11", to: "2026-03-11" }), page);
    expect(result).toMatchObject({ from: "2026-03-11", to: "2026-03-11", lateAfterMinutes: TRACKING_LATE_AFTER_MINUTES });
  });

  it("uses a single given day for both ends", async () => {
    const { reader, handler } = handlerWithReader();
    await handler.execute({ to: "2026-01-05" }, page);
    expect(reader.track).toHaveBeenCalledWith(expect.objectContaining({ from: "2026-01-05", to: "2026-01-05" }), page);
  });

  it("swaps a reversed range and passes the other filters through", async () => {
    const { reader, handler } = handlerWithReader();
    await handler.execute({ from: "2026-02-10", to: "2026-02-01", stage: "on_the_way", driverId: "d1", branchId: "b1" }, page);
    expect(reader.track).toHaveBeenCalledWith(
      { from: "2026-02-01", to: "2026-02-10", stage: "on_the_way", driverId: "d1", branchId: "b1" },
      page
    );
  });
});
