import { pgTable, text, timestamp, check, uuid, integer, numeric, jsonb, foreignKey, uniqueIndex, index, primaryKey } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { CashDrawerEntryLine } from "../../domain/cash-drawer-entry.aggregate";
import { branches } from "../../../branches/infrastructure/persistence/branches.tables";
import { users } from "../../../identity-access/infrastructure/persistence/identity-access.tables";
import { payrollAdjustments } from "../../../hr-payroll/infrastructure/persistence/hr-payroll.tables";
import { purchases } from "../../../purchases/infrastructure/persistence/purchases.tables";

export const cashDrawerEntries = pgTable("cash_drawer_entries", {
  id: uuid().primaryKey().notNull(),
  shift_id: uuid().notNull(),
  branch_id: uuid().notNull(),
  user_id: uuid().notNull(),
  entry_type: text().notNull(),
  amount: numeric().notNull().$type<number>(),
  label: text().notNull(),
  notes: text(),
  lines: jsonb().$type<CashDrawerEntryLine[]>().default([]).notNull(),
  vendor_name: text(),
  invoice_number: text(),
  created_by: uuid().notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  status: text().default("draft").notNull(),
  approved_by: uuid(),
  approved_at: timestamp({ withTimezone: true, mode: "date" }),
  updated_at: timestamp({ withTimezone: true, mode: "date" }),
}, (table) => [
  index("idx_cash_drawer_entries_branch_user_time").using("btree", table.branch_id.asc().nullsLast(), table.user_id.asc().nullsLast(), table.created_at.asc().nullsLast()),
  index("idx_cash_drawer_entries_shift").using("btree", table.shift_id.asc().nullsLast()),
  foreignKey({
      columns: [table.branch_id],
      foreignColumns: [branches.id],
      name: "cash_drawer_entries_branch_id_fkey"
    }),
  foreignKey({
      columns: [table.created_by],
      foreignColumns: [users.id],
      name: "cash_drawer_entries_created_by_fkey"
    }),
  foreignKey({
      columns: [table.shift_id],
      foreignColumns: [cashierShifts.id],
      name: "cash_drawer_entries_shift_id_fkey"
    }),
  foreignKey({
      columns: [table.user_id],
      foreignColumns: [users.id],
      name: "cash_drawer_entries_user_id_fkey"
    }),
  check("cash_drawer_entries_entry_type_check", sql`entry_type = ANY (ARRAY['EXPENSE'::text, 'PURCHASE'::text])`),
]);

export const cashierShifts = pgTable("cashier_shifts", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  branch_id: uuid().notNull(),
  user_id: uuid().notNull(),
  status: text().notNull(),
  opened_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  opening_cash: numeric().notNull().$type<number>(),
  opening_notes: text(),
  closed_at: timestamp({ withTimezone: true, mode: "date" }),
  closed_by: uuid(),
  actual_cash: numeric().$type<number>(),
  expected_cash: numeric().$type<number>(),
  cash_variance: numeric().$type<number>(),
  closing_notes: text(),
  cash_sales: numeric().default('0').notNull().$type<number>(),
  card_sales: numeric().default('0').notNull().$type<number>(),
  other_sales: numeric().default('0').notNull().$type<number>(),
  order_count: integer().default(0).notNull(),
  variance_status: text().default('NONE').notNull(),
  variance_reviewed_by: uuid(),
  variance_reviewed_at: timestamp({ withTimezone: true, mode: "date" }),
  variance_review_notes: text(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  cash_expenses_total: numeric().default('0').notNull().$type<number>(),
  cash_purchases_total: numeric().default('0').notNull().$type<number>(),
  reconciliation_status: text().default('PENDING').notNull(),
  reconciled_by: uuid(),
  reconciled_at: timestamp({ withTimezone: true, mode: "date" }),
  reconciliation_notes: text(),
  shortage_amount: numeric().default('0').notNull().$type<number>(),
  shortage_adjustment_id: uuid(),
  shortage_resolution: text(),
  shortage_purchase_id: uuid(),
}, (table) => [
  uniqueIndex("idx_cashier_shifts_one_active_per_user").using("btree", table.user_id.asc().nullsLast()).where(sql`(status = 'ACTIVE'::text)`),
  index("idx_cashier_shifts_branch_opened_at").using("btree", table.branch_id.asc().nullsLast(), table.opened_at.desc().nullsFirst()),
  foreignKey({
      columns: [table.branch_id],
      foreignColumns: [branches.id],
      name: "cashier_shifts_branch_id_fkey"
    }),
  foreignKey({
      columns: [table.closed_by],
      foreignColumns: [users.id],
      name: "cashier_shifts_closed_by_fkey"
    }),
  foreignKey({
      columns: [table.user_id],
      foreignColumns: [users.id],
      name: "cashier_shifts_user_id_fkey"
    }),
  foreignKey({
      columns: [table.variance_reviewed_by],
      foreignColumns: [users.id],
      name: "cashier_shifts_variance_reviewed_by_fkey"
    }),
  index("idx_cashier_shifts_branch_reconciliation").using("btree", table.branch_id.asc().nullsLast(), table.reconciliation_status.asc().nullsLast()),
  foreignKey({
      columns: [table.reconciled_by],
      foreignColumns: [users.id],
      name: "cashier_shifts_reconciled_by_fkey"
    }),
  foreignKey({
      columns: [table.shortage_adjustment_id],
      foreignColumns: [payrollAdjustments.id],
      name: "cashier_shifts_shortage_adjustment_id_fkey"
    }),
  foreignKey({
      columns: [table.shortage_purchase_id],
      foreignColumns: [purchases.id],
      name: "cashier_shifts_shortage_purchase_id_fkey"
    }),
  check("cashier_shifts_shortage_resolution_check", sql`shortage_resolution = ANY (ARRAY['CASHIER_ADVANCE'::text, 'PURCHASE'::text])`),
  check("cashier_shifts_reconciliation_status_check", sql`reconciliation_status = ANY (ARRAY['PENDING'::text, 'RECONCILED'::text])`),
  check("cashier_shifts_shortage_amount_check", sql`shortage_amount >= (0)::numeric`),
  check("cashier_shifts_status_check", sql`status = ANY (ARRAY['ACTIVE'::text, 'CLOSED'::text, 'PENDING_REVIEW'::text])`),
  check("cashier_shifts_variance_status_check", sql`variance_status = ANY (ARRAY['NONE'::text, 'PENDING_REVIEW'::text, 'APPROVED'::text, 'ACKNOWLEDGED'::text])`),
]);
