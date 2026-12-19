import "reflect-metadata";
import "dotenv/config";
import { randomUUID } from "crypto";
import { NestFactory } from "@nestjs/core";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { assertLocalDevDatabase } from "./seed-dev";
import { SimulatedClock, addDays, cairoTime } from "./demo/clock";
import { seededRandom } from "./demo/seed-context";
import type { Database } from "../../src/shared/database/database.token";

const EXTERNAL_SERVICE_KEYS = [
  "SMS_WEBHOOK_URL",
  "SMS_WEBHOOK_AUTH_HEADER",
  "GEMINI_API_KEY",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_STAFF_NOTIFY_NUMBER",
  "META_PAGE_ACCESS_TOKEN",
];

const OPENING_CASH = 1500;
const PAYMENT_WEIGHTS: { kind: "cash" | "card_or_wallet"; namePart: string; weight: number }[] = [
  { kind: "cash", namePart: "نقد", weight: 55 },
  { kind: "card_or_wallet", namePart: "فيزا", weight: 20 },
  { kind: "card_or_wallet", namePart: "إنستاباي", weight: 12 },
  { kind: "card_or_wallet", namePart: "أورانج", weight: 5 },
];
const DRAWER_EXPENSES = [
  { entryType: "EXPENSE" as const, label: "مواصلات طيار", min: 30, max: 80 },
  { entryType: "EXPENSE" as const, label: "إكرامية عامل نظافة", min: 20, max: 50 },
  { entryType: "PURCHASE" as const, label: "عيش بلدي", min: 60, max: 140 },
  { entryType: "PURCHASE" as const, label: "ليمون ونعناع", min: 40, max: 90 },
];
const CLOSING_PATTERN = ["exact", "exact", "smallShortage", "exact", "bigShortage", "exact", "surplus", "smallShortage"] as const;

type ClosingKind = (typeof CLOSING_PATTERN)[number];

interface CashierRef {
  userId: string;
  name: string;
  branchId: string;
  managerId: string;
}

function parseDays(argv: string[]): number {
  const index = argv.indexOf("--days");
  const days = index >= 0 ? Number(argv[index + 1]) : 7;
  if (!Number.isInteger(days) || days < 1 || days > 60) throw new Error("--days must be an integer between 1 and 60");
  return days;
}

function between(rand: () => number, min: number, max: number): number {
  return Math.floor(rand() * (max - min + 1)) + min;
}

function pickWeighted<T>(rand: () => number, items: readonly T[], weight: (item: T) => number): T {
  const total = items.reduce((sum, item) => sum + weight(item), 0);
  let roll = rand() * total;
  for (const item of items) {
    roll -= weight(item);
    if (roll <= 0) return item;
  }
  return items[items.length - 1];
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function closingVariance(rand: () => number, kind: ClosingKind): number {
  if (kind === "smallShortage") return -between(rand, 8, 18);
  if (kind === "bigShortage") return -between(rand, 60, 150);
  if (kind === "surplus") return between(rand, 5, 15);
  return 0;
}

async function main() {
  const url = process.env.DATABASE_URL;
  assertLocalDevDatabase(url);
  const days = parseDays(process.argv);

  process.env.TZ = "UTC";
  process.env.ACCOUNTING_ENFORCEMENT = "strict";
  for (const key of EXTERNAL_SERVICE_KEYS) delete process.env[key];

  const { businessDateString } = await import("../../src/shared/time/business-date");
  const lastDay = addDays(businessDateString(new Date()), -1);
  const firstDay = addDays(lastDay, -(days - 1));

  const clock = new SimulatedClock();
  clock.install();

  const { AppModule } = await import("../../src/app.module");
  const { DATABASE } = await import("../../src/shared/database/database.token");
  const { users, userRoles } = await import("../../src/contexts/identity-access/infrastructure/persistence/identity-access.tables");
  const { employees } = await import("../../src/contexts/hr-payroll/infrastructure/persistence/hr-payroll.tables");
  const { cashierShifts } = await import("../../src/contexts/shifts/infrastructure/persistence/shifts.tables");
  const { paymentMethods } = await import("../../src/contexts/payment-control/infrastructure/persistence/payment-control.tables");
  const { menuItems, menuItemVariants } = await import("../../src/contexts/catalog/infrastructure/persistence/catalog.tables");
  const { RegisterOrderHandler } = await import("../../src/contexts/orders/application/commands/register-order.handler");
  const { AdvanceKitchenStatusHandler } = await import("../../src/contexts/orders/application/commands/advance-kitchen-status.handler");
  const { UpdateOrderStatusHandler } = await import("../../src/contexts/orders/application/commands/update-order-status.handler");
  const { CancelOrderHandler } = await import("../../src/contexts/orders/application/commands/cancel-order.handler");
  const { OpenShiftHandler } = await import("../../src/contexts/shifts/application/commands/open-shift.handler");
  const { CloseShiftHandler } = await import("../../src/contexts/shifts/application/commands/close-shift.handler");
  const { ReviewShiftVarianceHandler } = await import("../../src/contexts/shifts/application/commands/review-shift-variance.handler");
  const { RegisterCashDrawerEntryHandler } = await import("../../src/contexts/shifts/application/commands/register-cash-drawer-entry.handler");
  const { ApproveCashDrawerEntryHandler } = await import("../../src/contexts/shifts/application/commands/manage-cash-drawer-entry.handlers");
  const { ReconcileShiftHandler } = await import("../../src/contexts/shifts/application/commands/reconcile-shift.handler");
  const { PreviewShiftHandler } = await import("../../src/contexts/shifts/application/queries/preview-shift.handler");

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] });
  const get = <T>(type: new (...args: never[]) => T): T => app.get(type, { strict: false });
  const rand = seededRandom(20261122);
  const stats = { shifts: 0, orders: 0, cancelled: 0, failedOrders: 0, drawerEntries: 0, reviewed: 0, reconciled: 0, staleClosed: 0, skipped: 0 };

  try {
    const db: Database = app.get(DATABASE, { strict: false });

    const cashierRows = await db
      .select({ userId: users.id, name: users.name, branchId: users.branch_id })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.user_id, users.id))
      .innerJoin(employees, eq(employees.user_id, users.id))
      .where(and(eq(userRoles.role, "cashier"), eq(users.is_active, true), isNotNull(users.branch_id)))
      .orderBy(asc(users.name));
    const managerRows = await db
      .select({ userId: users.id, branchId: users.branch_id })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.user_id, users.id))
      .where(and(eq(userRoles.role, "branch_manager"), eq(users.is_active, true)));
    const [accountant] = await db
      .select({ userId: users.id, name: users.name })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.user_id, users.id))
      .where(and(eq(userRoles.role, "accountant"), eq(users.is_active, true)))
      .orderBy(asc(users.name))
      .limit(1);

    const cashiers: CashierRef[] = cashierRows.map((row) => ({
      userId: row.userId,
      name: row.name,
      branchId: row.branchId!,
      managerId: managerRows.find((manager) => manager.branchId === row.branchId)?.userId ?? row.userId,
    }));
    if (cashiers.length === 0) throw new Error("No active cashier with a branch and an HR employee record - run `pnpm seed:demo` first");

    const methods = await db.select({ id: paymentMethods.id, name: paymentMethods.name, kind: paymentMethods.kind }).from(paymentMethods).where(eq(paymentMethods.is_active, true));
    const weightedMethods = PAYMENT_WEIGHTS.flatMap((entry) => {
      const method = methods.find((m) => m.kind === entry.kind && m.name.includes(entry.namePart));
      return method ? [{ ...method, weight: entry.weight }] : [];
    });
    if (!weightedMethods.some((m) => m.kind === "cash")) throw new Error("No active cash payment method");

    const variants = await db
      .select({ id: menuItemVariants.id })
      .from(menuItemVariants)
      .innerJoin(menuItems, eq(menuItems.id, menuItemVariants.item_id))
      .where(and(eq(menuItems.is_active, true), eq(menuItems.kind, "item"), eq(menuItems.awaiting_recipe, false)));
    if (variants.length === 0) throw new Error("No active menu items - run `pnpm seed:demo` first");

    for (const cashier of cashiers) {
      const [stale] = await db
        .select({ id: cashierShifts.id, openedAt: cashierShifts.opened_at })
        .from(cashierShifts)
        .where(and(eq(cashierShifts.user_id, cashier.userId), eq(cashierShifts.status, "ACTIVE")));
      if (!stale) continue;
      const staleDay = businessDateString(stale.openedAt);
      clock.set(cairoTime(staleDay, 23, 45));
      const preview = await get(PreviewShiftHandler).execute(stale.id);
      await get(CloseShiftHandler).execute({ shiftId: stale.id, actualCash: round2(preview.expectedCash), closingNotes: "قفل تلقائي من سكريبت بيانات التجربة", closedBy: cashier.userId });
      stats.staleClosed++;
    }

    const createdShiftIds: { id: string; kind: ClosingKind }[] = [];
    let patternIndex = 0;

    for (let day = firstDay; day <= lastDay; day = addDays(day, 1)) {
      for (const cashier of cashiers) {
        const existingThatDay = await db
          .select({ openedAt: cashierShifts.opened_at })
          .from(cashierShifts)
          .where(eq(cashierShifts.user_id, cashier.userId));
        if (existingThatDay.some((row) => businessDateString(row.openedAt) === day)) {
          stats.skipped++;
          continue;
        }

        clock.set(cairoTime(day, 11, 50));
        const shift = await get(OpenShiftHandler).execute({ branchId: cashier.branchId, userId: cashier.userId, openingCash: OPENING_CASH, openingNotes: `عهدة الدرج ${OPENING_CASH} جنيه` });

        const orderCount = between(rand, 10, 18);
        const times = Array.from({ length: orderCount }, () => {
          const dinner = rand() < 0.6;
          return cairoTime(day, dinner ? between(rand, 18, 22) : between(rand, 12, 17), between(rand, 0, 59));
        }).sort((a, b) => a.getTime() - b.getTime());

        for (const at of times) {
          clock.set(at);
          const method = pickWeighted(rand, weightedMethods, (m) => m.weight);
          const lines = Array.from({ length: between(rand, 1, 3) }, () => ({ variantId: variants[between(rand, 0, variants.length - 1)].id, quantity: rand() < 0.15 ? 2 : 1 }));
          const dineIn = rand() < 0.35;
          try {
            const order = await get(RegisterOrderHandler).execute({
              branchId: cashier.branchId,
              orderType: dineIn ? "dinein" : "takeaway",
              tableNumber: dineIn ? `T${between(rand, 1, 14)}` : null,
              items: lines,
              createdBy: cashier.userId,
              paymentMethodId: method.id,
              clientRequestId: randomUUID(),
              source: "pos",
              stockApproved: true,
            });
            stats.orders++;
            if (rand() < 0.05) {
              clock.advanceMinutes(between(rand, 2, 6));
              await get(CancelOrderHandler).execute({ orderId: order.id, reason: "العميل لغى الطلب", cancelledBy: cashier.managerId });
              stats.cancelled++;
              continue;
            }
            for (const step of ["PREPARING", "READY"]) {
              clock.advanceMinutes(between(rand, 2, 8));
              try {
                await get(AdvanceKitchenStatusHandler).execute({ orderId: order.id, kitchenStatus: step });
              } catch (err) {
                // الطلب ممكن يتقبل تلقائي ويبدأ PREPARING من التسجيل
                if (step !== "PREPARING") throw err;
              }
            }
            clock.advanceMinutes(dineIn ? between(rand, 15, 40) : between(rand, 1, 5));
            await get(UpdateOrderStatusHandler).execute({ orderId: order.id, status: "completed" });
          } catch (err) {
            stats.failedOrders++;
            if (stats.failedOrders <= 3) console.warn(`   ⚠️  order on ${day}: ${err instanceof Error ? err.message : String(err)}`);
          }
        }

        if (rand() < 0.6) {
          const entry = DRAWER_EXPENSES[between(rand, 0, DRAWER_EXPENSES.length - 1)];
          clock.set(cairoTime(day, between(rand, 14, 20), between(rand, 0, 59)));
          const drawerEntry = await get(RegisterCashDrawerEntryHandler).execute({
            shiftId: shift.id,
            entryType: entry.entryType,
            amount: between(rand, entry.min, entry.max),
            label: entry.label,
            createdBy: cashier.userId,
          });
          // الكاشير بيسجّل مسودة؛ المحاسب بيعتمد (القيد المحاسبي بيحصل وقتها)
          if (accountant) await get(ApproveCashDrawerEntryHandler).execute({ shiftId: shift.id, entryId: drawerEntry.id, approvedBy: accountant.userId });
          stats.drawerEntries++;
        }

        clock.set(cairoTime(day, 23, 45));
        const kind = CLOSING_PATTERN[patternIndex++ % CLOSING_PATTERN.length];
        const preview = await get(PreviewShiftHandler).execute(shift.id);
        const closed = await get(CloseShiftHandler).execute({
          shiftId: shift.id,
          actualCash: round2(preview.expectedCash + closingVariance(rand, kind)),
          closingNotes: kind === "bigShortage" ? "عجز في الدرج - تم إبلاغ المدير" : null,
          closedBy: cashier.userId,
        });
        if (closed.status === "PENDING_REVIEW") {
          clock.advanceMinutes(10);
          await get(ReviewShiftVarianceHandler).execute({ shiftId: closed.id, decision: "approve", notes: "تمت مراجعة الكاميرات", reviewerId: cashier.managerId });
          stats.reviewed++;
        }
        createdShiftIds.push({ id: shift.id, kind });
        stats.shifts++;
      }
      console.log(`   📅 ${day}: ${stats.shifts} shifts so far`);
    }

    if (accountant && createdShiftIds.length > 0) {
      clock.set(cairoTime(addDays(lastDay, 0), 10, 0));
      const settled = await db.select({ id: cashierShifts.id, variance: cashierShifts.cash_variance, reconciliation: cashierShifts.reconciliation_status }).from(cashierShifts).where(inArray(cashierShifts.id, createdShiftIds.slice(0, Math.ceil(createdShiftIds.length / 2)).map((s) => s.id)));
      const balanced = settled.find((s) => Number(s.variance) >= 0 && s.reconciliation === "PENDING");
      const shortages = settled.filter((s) => Number(s.variance) < 0 && s.reconciliation === "PENDING");
      const reconcile = get(ReconcileShiftHandler);
      if (balanced) {
        await reconcile.execute({ shiftId: balanced.id, shortageAmount: 0, notes: "مطابق", reconciledBy: accountant.userId });
        stats.reconciled++;
      }
      if (shortages[0]) {
        await reconcile.execute({ shiftId: shortages[0].id, shortageAmount: round2(-Number(shortages[0].variance)), shortageResolution: "CASHIER_ADVANCE", notes: "عجز درج", reconciledBy: accountant.userId });
        stats.reconciled++;
      }
      if (shortages[1]) {
        await reconcile.execute({ shiftId: shortages[1].id, shortageAmount: round2(-Number(shortages[1].variance)), shortageResolution: "PURCHASE", purchaseDescription: "أكياس تيك أواي", notes: "اتشرت من الدرج ومتسجلتش", reconciledBy: accountant.userId });
        stats.reconciled++;
      }
    }

    clock.uninstall();
    console.log(`\n✅ Shift seed done - ${firstDay} → ${lastDay} for ${cashiers.map((c) => c.name).join("، ")}`);
    for (const [key, value] of Object.entries(stats)) console.log(`   ${key.padEnd(16)} ${value}`);
    if (accountant) console.log(`   reconciled by    ${accountant.name}`);
  } finally {
    clock.uninstall();
    await app.close();
  }
}

main().catch((err) => {
  console.error("❌ Shift seed failed:", err instanceof Error ? err.stack ?? err.message : err);
  process.exit(1);
});
