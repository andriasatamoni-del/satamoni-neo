import { pgTable, text, uuid, boolean, integer, numeric, timestamp, foreignKey, uniqueIndex, check, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { companies } from "../../../companies/infrastructure/persistence/companies.tables";
import { SATAMONI_COMPANY_ID } from "../../../companies/domain/company";

export const branches = pgTable("branches", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  name: text().notNull(),
  address: text(),
  phone: text(),
  hours: text(),
  lat: numeric().$type<number>(),
  lng: numeric().$type<number>(),
  is_central_kitchen: boolean().default(false).notNull(),
  supports_dine_in: boolean().default(true).notNull(),
  legacy_branch_id: integer(),
  company_id: uuid().default(SATAMONI_COMPANY_ID).notNull(),
}, (table) => [
  index("idx_branches_company").using("btree", table.company_id.asc().nullsLast()),
  foreignKey({
      columns: [table.company_id],
      foreignColumns: [companies.id],
      name: "branches_company_id_fkey"
    }),
]);

export const deliveryAreas = pgTable("delivery_areas", {
  id: uuid().primaryKey().notNull(),
  name: text().notNull(),
  branch_id: uuid(),
  delivery_fee: numeric().default("0").notNull().$type<number>(),
  is_active: boolean().default(true).notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("delivery_areas_name_key").using("btree", sql`lower(btrim(name))`),
  index("idx_delivery_areas_branch").using("btree", table.branch_id.asc().nullsLast()),
  foreignKey({
      columns: [table.branch_id],
      foreignColumns: [branches.id],
      name: "delivery_areas_branch_id_fkey"
    }).onDelete("set null"),
  check("delivery_areas_fee_non_negative", sql`delivery_fee >= 0`),
  check("delivery_areas_name_not_blank", sql`btrim(name) <> ''`),
]);
