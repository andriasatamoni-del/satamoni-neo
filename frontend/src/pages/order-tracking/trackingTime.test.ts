import { describe, expect, it } from "vitest";
import { elapsedSinceCreation, elapsedSinceDispatch, formatMinutes, isLate, todayInCairo } from "./trackingTime";
import type { TrackedOrder } from "./trackingTypes";

const NOW = new Date("2026-05-01T12:00:00Z").getTime();
const minutesAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

function order(overrides: Partial<TrackedOrder> = {}): Pick<TrackedOrder, "stage" | "createdAt" | "assignment"> {
  return { stage: "preparing", createdAt: minutesAgo(30), assignment: null, ...overrides };
}

const assignment = (assignedMinutesAgo: number, deliveredMinutesAgo: number | null = null) => ({
  id: "a1", status: deliveredMinutesAgo === null ? "OUT_FOR_DELIVERY" : "DELIVERED", driverId: "d1", driverName: "حسن", driverPhone: null,
  assignedAt: minutesAgo(assignedMinutesAgo), deliveredAt: deliveredMinutesAgo === null ? null : minutesAgo(deliveredMinutesAgo),
  collectedAmount: null, settled: false,
});

describe("order tracking times", () => {
  it("counts an open order's age up to now", () => {
    expect(elapsedSinceCreation(order(), NOW)).toBe(30);
  });

  it("freezes a collected order's age at delivery and hides it when unknown", () => {
    expect(elapsedSinceCreation(order({ stage: "collected", createdAt: minutesAgo(60), assignment: assignment(40, 20) }), NOW)).toBe(40);
    expect(elapsedSinceCreation(order({ stage: "collected" }), NOW)).toBeNull();
    expect(elapsedSinceCreation(order({ stage: "cancelled" }), NOW)).toBeNull();
  });

  it("counts time since the driver left only while on the way, then until delivery", () => {
    expect(elapsedSinceDispatch(order({ stage: "on_the_way", assignment: assignment(12) }), NOW)).toBe(12);
    expect(elapsedSinceDispatch(order({ stage: "ready", assignment: { ...assignment(12), status: "ASSIGNED" } }), NOW)).toBeNull();
    expect(elapsedSinceDispatch(order({ stage: "collected", assignment: assignment(40, 15) }), NOW)).toBe(25);
    expect(elapsedSinceDispatch(order(), NOW)).toBeNull();
  });

  it("flags open orders older than the threshold as late", () => {
    expect(isLate(order({ createdAt: minutesAgo(46) }), NOW, 45)).toBe(true);
    expect(isLate(order({ createdAt: minutesAgo(45) }), NOW, 45)).toBe(false);
    expect(isLate(order({ stage: "collected", createdAt: minutesAgo(200) }), NOW, 45)).toBe(false);
  });

  it("formats minutes as hours and minutes", () => {
    expect(formatMinutes(7)).toBe("7 د");
    expect(formatMinutes(60)).toBe("1 س");
    expect(formatMinutes(95)).toBe("1 س 35 د");
  });

  it("uses the Cairo calendar day for the default date", () => {
    expect(todayInCairo(new Date("2026-03-10T23:30:00Z"))).toBe("2026-03-11");
  });
});
