import type { TrackedOrder } from "./trackingTypes";

const MINUTE_MS = 60_000;

export function minutesBetween(fromIso: string, to: number | string): number {
  const end = typeof to === "number" ? to : new Date(to).getTime();
  return Math.max(0, Math.floor((end - new Date(fromIso).getTime()) / MINUTE_MS));
}

export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} د`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} س` : `${hours} س ${rest} د`;
}

export function isOpen(order: Pick<TrackedOrder, "stage">): boolean {
  return order.stage !== "collected" && order.stage !== "cancelled";
}

export function elapsedSinceCreation(order: Pick<TrackedOrder, "stage" | "createdAt" | "assignment">, now: number): number | null {
  if (isOpen(order)) return minutesBetween(order.createdAt, now);
  if (order.stage === "collected" && order.assignment?.deliveredAt) return minutesBetween(order.createdAt, order.assignment.deliveredAt);
  return null;
}

export function elapsedSinceDispatch(order: Pick<TrackedOrder, "stage" | "assignment">, now: number): number | null {
  const assignment = order.assignment;
  if (!assignment) return null;
  if (assignment.deliveredAt) return minutesBetween(assignment.assignedAt, assignment.deliveredAt);
  if (order.stage === "on_the_way") return minutesBetween(assignment.assignedAt, now);
  return null;
}

export function isLate(order: Pick<TrackedOrder, "stage" | "createdAt">, now: number, lateAfterMinutes: number): boolean {
  return isOpen(order) && minutesBetween(order.createdAt, now) > lateAfterMinutes;
}

export function todayInCairo(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function formatClock(iso: string): string {
  return new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

export function formatDayAndClock(iso: string): string {
  return new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}
