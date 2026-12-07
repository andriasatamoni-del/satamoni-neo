import { pgTable, text, uuid, boolean, integer, numeric, foreignKey, index } from "drizzle-orm/pg-core";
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
