import { pgTable, text, timestamp, uuid, boolean, numeric, unique, check, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const companies = pgTable("companies", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  code: text().notNull(),
  name: text().notNull(),
  name_en: text(),
  legal_name: text(),
  tax_registration_number: text(),
  commercial_register: text(),
  tax_office: text(),
  address: text(),
  phone: text(),
  vat_registered: boolean().default(false).notNull(),
  default_intercompany_markup_pct: numeric().default('0').notNull().$type<number>(),
  is_default: boolean().default(false).notNull(),
  is_active: boolean().default(true).notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  unique("companies_code_key").on(table.code),
  uniqueIndex("uq_companies_single_default").using("btree", table.is_default.asc().nullsLast()).where(sql`is_default`),
  check("companies_markup_check", sql`default_intercompany_markup_pct >= (0)::numeric`),
]);
