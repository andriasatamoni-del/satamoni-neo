import { pgTable, pgSequence, text, timestamp, unique, check, uuid, boolean, integer, numeric, foreignKey, uniqueIndex, index, primaryKey } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { localDate } from "../../../../shared/database/columns";
import { branches } from "../../../branches/infrastructure/persistence/branches.tables";
import { users } from "../../../identity-access/infrastructure/persistence/identity-access.tables";
import { companies } from "../../../companies/infrastructure/persistence/companies.tables";
import { SATAMONI_COMPANY_ID } from "../../../companies/domain/company";

export const journalEntryNumberSeq = pgSequence("journal_entry_number_seq", {  startWith: "1", increment: "1", minValue: "1", maxValue: "9223372036854775807", cache: "1", cycle: false })

export const accounts = pgTable("accounts", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  code: text().notNull(),
  name: text().notNull(),
  account_type: text().notNull(),
  parent_account_id: uuid(),
  branch_id: uuid(),
  is_active: boolean().default(true).notNull(),
  is_system_account: boolean().default(false).notNull(),
  legacy_account_id: integer(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  company_id: uuid().default(SATAMONI_COMPANY_ID).notNull(),
  name_en: text(),
  normal_balance: text(),
  is_postable: boolean().default(true).notNull(),
  description: text(),
  increases_when: text(),
  decreases_when: text(),
  example: text(),
}, (table) => [
  foreignKey({
      columns: [table.branch_id],
      foreignColumns: [branches.id],
      name: "accounts_branch_id_fkey"
    }),
  foreignKey({
      columns: [table.company_id],
      foreignColumns: [companies.id],
      name: "accounts_company_id_fkey"
    }),
  foreignKey({
      columns: [table.parent_account_id],
      foreignColumns: [table.id],
      name: "accounts_parent_account_id_fkey"
    }),
  unique("accounts_company_code_key").on(table.company_id, table.code),
  check("accounts_normal_balance_check", sql`normal_balance IS NULL OR normal_balance = ANY (ARRAY['DEBIT'::text, 'CREDIT'::text])`),
  check("accounts_account_type_check", sql`account_type = ANY (ARRAY['ASSET'::text, 'LIABILITY'::text, 'EQUITY'::text, 'REVENUE'::text, 'COGS'::text, 'EXPENSE'::text])`),
]);

// مراكز التكلفة: كل سطر في القيد ممكن يتعلّم بمركز تكلفة (فرع، مطبخ مركزي، توصيل، حدث...) عشان نطلع ربحية كل مركز.
export const costCenters = pgTable("cost_centers", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  company_id: uuid().notNull(),
  code: text().notNull(),
  name: text().notNull(),
  is_active: boolean().default(true).notNull(),
  /** لو المركز ده فرع: أي سطر إيراد/مصروف في قيد الفرع من غير مركز بيتحسب عليه في التقرير */
  branch_id: uuid(),
  notes: text(),
  created_by: uuid(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  unique("cost_centers_company_code_key").on(table.company_id, table.code),
  uniqueIndex("uq_cost_centers_branch").using("btree", table.branch_id.asc().nullsLast()).where(sql`branch_id IS NOT NULL`),
  foreignKey({ columns: [table.branch_id], foreignColumns: [branches.id], name: "cost_centers_branch_id_fkey" }),
  foreignKey({ columns: [table.company_id], foreignColumns: [companies.id], name: "cost_centers_company_id_fkey" }),
  foreignKey({ columns: [table.created_by], foreignColumns: [users.id], name: "cost_centers_created_by_fkey" }),
]);

export const journalEntryLines = pgTable("journal_entry_lines", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  journal_entry_id: uuid().notNull(),
  account_id: uuid().notNull(),
  debit: numeric().default('0').notNull().$type<number>(),
  credit: numeric().default('0').notNull().$type<number>(),
  description: text(),
  reference_type: text(),
  reference_id: text(),
  cost_center_id: uuid(),
}, (table) => [
  index("idx_journal_entry_lines_cost_center").using("btree", table.cost_center_id.asc().nullsLast()).where(sql`cost_center_id IS NOT NULL`),
  foreignKey({ columns: [table.cost_center_id], foreignColumns: [costCenters.id], name: "journal_entry_lines_cost_center_id_fkey" }),
  index("idx_journal_entry_lines_account").using("btree", table.account_id.asc().nullsLast()),
  index("idx_journal_entry_lines_entry").using("btree", table.journal_entry_id.asc().nullsLast()),
  foreignKey({
      columns: [table.account_id],
      foreignColumns: [accounts.id],
      name: "journal_entry_lines_account_id_fkey"
    }),
  foreignKey({
      columns: [table.journal_entry_id],
      foreignColumns: [journalEntries.id],
      name: "journal_entry_lines_journal_entry_id_fkey"
    }).onDelete("cascade"),
  check("journal_entry_lines_credit_check", sql`credit >= (0)::numeric`),
  check("journal_entry_lines_debit_check", sql`debit >= (0)::numeric`),
  check("journal_entry_lines_not_both_check", sql`NOT ((debit > (0)::numeric) AND (credit > (0)::numeric))`),
]);

export const accountingPeriods = pgTable("accounting_periods", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  year: integer().notNull(),
  month: integer().notNull(),
  status: text().default('OPEN').notNull(),
  closed_by: uuid(),
  closed_at: timestamp({ withTimezone: true, mode: "date" }),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
      columns: [table.closed_by],
      foreignColumns: [users.id],
      name: "accounting_periods_closed_by_fkey"
    }),
  unique("accounting_periods_year_month_unique").on(table.year, table.month),
  check("accounting_periods_status_check", sql`status = ANY (ARRAY['OPEN'::text, 'CLOSED'::text])`),
]);

export const fiscalYearClosings = pgTable("fiscal_year_closings", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  year: integer().notNull(),
  net_income: numeric().default('0').notNull().$type<number>(),
  closed_by: uuid(),
  closed_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  journal_entry_id: uuid().notNull(),
  company_id: uuid().default(SATAMONI_COMPANY_ID).notNull(),
}, (table) => [
  foreignKey({
      columns: [table.company_id],
      foreignColumns: [companies.id],
      name: "fiscal_year_closings_company_id_fkey"
    }),
  foreignKey({
      columns: [table.closed_by],
      foreignColumns: [users.id],
      name: "fiscal_year_closings_closed_by_fkey"
    }),
  foreignKey({
      columns: [table.journal_entry_id],
      foreignColumns: [journalEntries.id],
      name: "fiscal_year_closings_journal_entry_id_fkey"
    }),
  unique("fiscal_year_closings_company_year_key").on(table.company_id, table.year),
]);

export const journalEntries = pgTable("journal_entries", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  entry_number: text(),
  entry_date: localDate().notNull(),
  description: text(),
  source_type: text().notNull(),
  source_id: text(),
  branch_id: uuid(),
  status: text().default('POSTED').notNull(),
  created_by: uuid(),
  posted_at: timestamp({ withTimezone: true, mode: "date" }),
  reversed_at: timestamp({ withTimezone: true, mode: "date" }),
  reversal_of_entry_id: uuid(),
  reversal_reason: text(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  posted_by: uuid(),
  company_id: uuid().default(SATAMONI_COMPANY_ID).notNull(),
}, (table) => [
  index("idx_journal_entries_company_date").using("btree", table.company_id.asc().nullsLast(), table.entry_date.asc().nullsLast()),
  foreignKey({
      columns: [table.company_id],
      foreignColumns: [companies.id],
      name: "journal_entries_company_id_fkey"
    }),
  index("idx_journal_entries_branch_date").using("btree", table.branch_id.asc().nullsLast(), table.entry_date.asc().nullsLast()),
  index("idx_journal_entries_created_at").using("btree", table.created_at.desc().nullsFirst()),
  index("idx_journal_entries_entry_date").using("btree", table.entry_date.asc().nullsLast()),
  index("idx_journal_entries_source").using("btree", table.source_type.asc().nullsLast(), table.source_id.asc().nullsLast()),
  uniqueIndex("uq_journal_entries_auto_source").using("btree", table.source_type.asc().nullsLast(), table.source_id.asc().nullsLast()).where(sql`((source_id IS NOT NULL) AND (source_type = ANY (ARRAY['order_sale'::text, 'order_cogs'::text, 'goods_receipt'::text, 'payroll_run'::text, 'payment_adjustment'::text, 'purchase'::text, 'cash_drawer_entry'::text, 'shift_variance'::text, 'driver_settlement'::text, 'driver_attendance_shift'::text, 'conversion_order'::text, 'stock_count'::text, 'supplier_invoice_variance'::text])) AND (created_at >= '2026-10-02 00:00:00+00'::timestamp with time zone))`),
  uniqueIndex("uq_journal_entries_single_reversal").using("btree", table.reversal_of_entry_id.asc().nullsLast()).where(sql`((reversal_of_entry_id IS NOT NULL) AND (created_at >= '2026-10-02 00:00:00+00'::timestamp with time zone))`),
  foreignKey({
      columns: [table.branch_id],
      foreignColumns: [branches.id],
      name: "journal_entries_branch_id_fkey"
    }),
  foreignKey({
      columns: [table.created_by],
      foreignColumns: [users.id],
      name: "journal_entries_created_by_fkey"
    }),
  foreignKey({
      columns: [table.posted_by],
      foreignColumns: [users.id],
      name: "journal_entries_posted_by_fkey"
    }),
  foreignKey({
      columns: [table.reversal_of_entry_id],
      foreignColumns: [table.id],
      name: "journal_entries_reversal_of_entry_id_fkey"
    }),
  unique("journal_entries_entry_number_key").on(table.entry_number),
  check("journal_entries_status_check", sql`status = ANY (ARRAY['DRAFT'::text, 'POSTED'::text, 'REVERSED'::text])`),
]);

export const companyPostingAccounts = pgTable("company_posting_accounts", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  company_id: uuid().notNull(),
  role: text().notNull(),
  branch_id: uuid(),
  account_id: uuid().notNull(),
  updated_by: uuid(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("uq_company_posting_accounts_company_role").using("btree", table.company_id.asc().nullsLast(), table.role.asc().nullsLast()).where(sql`(branch_id IS NULL)`),
  uniqueIndex("uq_company_posting_accounts_branch_role").using("btree", table.company_id.asc().nullsLast(), table.role.asc().nullsLast(), table.branch_id.asc().nullsLast()).where(sql`(branch_id IS NOT NULL)`),
  foreignKey({
      columns: [table.company_id],
      foreignColumns: [companies.id],
      name: "company_posting_accounts_company_id_fkey"
    }),
  foreignKey({
      columns: [table.branch_id],
      foreignColumns: [branches.id],
      name: "company_posting_accounts_branch_id_fkey"
    }).onDelete("cascade"),
  foreignKey({
      columns: [table.account_id],
      foreignColumns: [accounts.id],
      name: "company_posting_accounts_account_id_fkey"
    }),
  foreignKey({
      columns: [table.updated_by],
      foreignColumns: [users.id],
      name: "company_posting_accounts_updated_by_fkey"
    }),
]);

// سجل الأصول الثابتة: كل أصل بحساب الأصل بتاعه (1.2.x) وتكلفته وعمره الإنتاجي بالشهور. الإهلاك قسط ثابت شهري.
// opening_accumulated = إهلاك متراكم قبل ما الأصل يدخل البرنامج (للأصول اللي موجودة في الأرصدة الافتتاحية).
export const fixedAssets = pgTable("fixed_assets", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  company_id: uuid().notNull(),
  branch_id: uuid(),
  name: text().notNull(),
  asset_account_id: uuid().notNull(),
  acquisition_date: localDate().notNull(),
  cost: numeric().notNull().$type<number>(),
  salvage_value: numeric().default('0').notNull().$type<number>(),
  useful_life_months: integer().notNull(),
  opening_accumulated: numeric().default('0').notNull().$type<number>(),
  depreciation_start: localDate().notNull(),
  status: text().default('ACTIVE').notNull(),
  acquisition_entry_id: uuid(),
  disposed_at: localDate(),
  disposal_proceeds: numeric().$type<number>(),
  disposal_entry_id: uuid(),
  notes: text(),
  created_by: uuid(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("idx_fixed_assets_company").using("btree", table.company_id.asc().nullsLast()),
  foreignKey({ columns: [table.company_id], foreignColumns: [companies.id], name: "fixed_assets_company_id_fkey" }),
  foreignKey({ columns: [table.branch_id], foreignColumns: [branches.id], name: "fixed_assets_branch_id_fkey" }),
  foreignKey({ columns: [table.asset_account_id], foreignColumns: [accounts.id], name: "fixed_assets_asset_account_id_fkey" }),
  foreignKey({ columns: [table.acquisition_entry_id], foreignColumns: [journalEntries.id], name: "fixed_assets_acquisition_entry_id_fkey" }),
  foreignKey({ columns: [table.disposal_entry_id], foreignColumns: [journalEntries.id], name: "fixed_assets_disposal_entry_id_fkey" }),
  foreignKey({ columns: [table.created_by], foreignColumns: [users.id], name: "fixed_assets_created_by_fkey" }),
  check("fixed_assets_status_check", sql`status = ANY (ARRAY['ACTIVE'::text, 'DISPOSED'::text])`),
  check("fixed_assets_cost_check", sql`cost > (0)::numeric`),
  check("fixed_assets_salvage_check", sql`salvage_value >= (0)::numeric AND salvage_value < cost`),
  check("fixed_assets_life_check", sql`useful_life_months > 0`),
  check("fixed_assets_opening_check", sql`opening_accumulated >= (0)::numeric AND opening_accumulated <= cost - salvage_value`),
]);

// قسط الإهلاك اللي اترحّل لكل أصل في كل شهر. months > 1 لما أصل اتسجّل متأخر واتحسبله الشهور اللي فاتت مرة واحدة.
export const fixedAssetDepreciation = pgTable("fixed_asset_depreciation", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  asset_id: uuid().notNull(),
  company_id: uuid().notNull(),
  period: text().notNull(),
  months: integer().default(1).notNull(),
  amount: numeric().notNull().$type<number>(),
  journal_entry_id: uuid().notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("fixed_asset_depreciation_asset_period_key").using("btree", table.asset_id.asc().nullsLast(), table.period.asc().nullsLast()),
  index("idx_fixed_asset_depreciation_company_period").using("btree", table.company_id.asc().nullsLast(), table.period.asc().nullsLast()),
  foreignKey({ columns: [table.asset_id], foreignColumns: [fixedAssets.id], name: "fixed_asset_depreciation_asset_id_fkey" }).onDelete("cascade"),
  foreignKey({ columns: [table.company_id], foreignColumns: [companies.id], name: "fixed_asset_depreciation_company_id_fkey" }),
  foreignKey({ columns: [table.journal_entry_id], foreignColumns: [journalEntries.id], name: "fixed_asset_depreciation_journal_entry_id_fkey" }),
  check("fixed_asset_depreciation_period_check", sql`period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  check("fixed_asset_depreciation_amount_check", sql`amount > (0)::numeric`),
  check("fixed_asset_depreciation_months_check", sql`months > 0`),
]);

// الموازنة التقديرية: مبلغ شهري لكل حساب إيراد/تكلفة/مصروف. branch_id = null يعني موازنة عامة على مستوى الشركة.
export const budgetLines = pgTable("budget_lines", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  company_id: uuid().notNull(),
  year: integer().notNull(),
  month: integer().notNull(),
  branch_id: uuid(),
  account_id: uuid().notNull(),
  amount: numeric().notNull().$type<number>(),
  updated_by: uuid(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("budget_lines_scope_key").using(
    "btree",
    table.company_id.asc().nullsLast(),
    table.year.asc().nullsLast(),
    sql`coalesce(${table.branch_id}, '00000000-0000-0000-0000-000000000000'::uuid)`,
    table.account_id.asc().nullsLast(),
    table.month.asc().nullsLast()
  ),
  foreignKey({ columns: [table.company_id], foreignColumns: [companies.id], name: "budget_lines_company_id_fkey" }),
  foreignKey({ columns: [table.branch_id], foreignColumns: [branches.id], name: "budget_lines_branch_id_fkey" }),
  foreignKey({ columns: [table.account_id], foreignColumns: [accounts.id], name: "budget_lines_account_id_fkey" }),
  foreignKey({ columns: [table.updated_by], foreignColumns: [users.id], name: "budget_lines_updated_by_fkey" }),
  check("budget_lines_month_check", sql`month between 1 and 12`),
  check("budget_lines_year_check", sql`year between 2000 and 2100`),
]);

// مستندات ضريبة القيمة المضافة: فواتير بيع ضريبية (مش كل الأوردرات)، فواتير شراء عليها ضريبة، وسداد الضريبة.
export const vatDocuments = pgTable("vat_documents", {
  id: uuid().primaryKey().notNull(),
  company_id: uuid().notNull(),
  branch_id: uuid(),
  kind: text().notNull(),
  doc_date: localDate().notNull(),
  period: text().notNull(),
  document_number: text(),
  party_name: text(),
  supplier_id: uuid(),
  net_amount: numeric().default('0').notNull().$type<number>(),
  vat_amount: numeric().notNull().$type<number>(),
  rate: numeric().$type<number>(),
  counter_account_id: uuid().notNull(),
  journal_entry_id: uuid().notNull(),
  status: text().default('ACTIVE').notNull(),
  voided_by: uuid(),
  voided_at: timestamp({ withTimezone: true, mode: "date" }),
  void_reason: text(),
  notes: text(),
  created_by: uuid(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("idx_vat_documents_company_period").using("btree", table.company_id.asc().nullsLast(), table.period.asc().nullsLast()),
  foreignKey({ columns: [table.company_id], foreignColumns: [companies.id], name: "vat_documents_company_id_fkey" }),
  foreignKey({ columns: [table.branch_id], foreignColumns: [branches.id], name: "vat_documents_branch_id_fkey" }),
  foreignKey({ columns: [table.counter_account_id], foreignColumns: [accounts.id], name: "vat_documents_counter_account_id_fkey" }),
  foreignKey({ columns: [table.journal_entry_id], foreignColumns: [journalEntries.id], name: "vat_documents_journal_entry_id_fkey" }),
  foreignKey({ columns: [table.created_by], foreignColumns: [users.id], name: "vat_documents_created_by_fkey" }),
  foreignKey({ columns: [table.voided_by], foreignColumns: [users.id], name: "vat_documents_voided_by_fkey" }),
  check("vat_documents_kind_check", sql`kind = ANY (ARRAY['SALE'::text, 'PURCHASE'::text, 'PAYMENT'::text])`),
  check("vat_documents_status_check", sql`status = ANY (ARRAY['ACTIVE'::text, 'VOIDED'::text])`),
  check("vat_documents_period_check", sql`period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  check("vat_documents_amounts_check", sql`vat_amount > (0)::numeric AND net_amount >= (0)::numeric`),
]);

// قيود متكررة (إيجار، كهربا، اشتراكات...): قالب بحساب مدين وحساب دائن ومبلغ، بيتولّد منه قيد كل شهر.
export const recurringEntries = pgTable("recurring_entries", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  company_id: uuid().notNull(),
  name: text().notNull(),
  branch_id: uuid(),
  debit_account_id: uuid().notNull(),
  credit_account_id: uuid().notNull(),
  amount: numeric().notNull().$type<number>(),
  /** المبلغ بيتغير كل شهر (زي الكهربا) - بيتكتب وقت الترحيل */
  variable_amount: boolean().default(false).notNull(),
  day_of_month: integer().default(1).notNull(),
  start_period: text().notNull(),
  end_period: text(),
  is_active: boolean().default(true).notNull(),
  notes: text(),
  created_by: uuid(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("idx_recurring_entries_company").using("btree", table.company_id.asc().nullsLast()),
  foreignKey({ columns: [table.company_id], foreignColumns: [companies.id], name: "recurring_entries_company_id_fkey" }),
  foreignKey({ columns: [table.branch_id], foreignColumns: [branches.id], name: "recurring_entries_branch_id_fkey" }),
  foreignKey({ columns: [table.debit_account_id], foreignColumns: [accounts.id], name: "recurring_entries_debit_account_id_fkey" }),
  foreignKey({ columns: [table.credit_account_id], foreignColumns: [accounts.id], name: "recurring_entries_credit_account_id_fkey" }),
  foreignKey({ columns: [table.created_by], foreignColumns: [users.id], name: "recurring_entries_created_by_fkey" }),
  check("recurring_entries_amount_check", sql`amount >= (0)::numeric`),
  check("recurring_entries_day_check", sql`day_of_month between 1 and 28`),
  check("recurring_entries_period_check", sql`start_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND (end_period IS NULL OR (end_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND end_period >= start_period))`),
  check("recurring_entries_accounts_check", sql`debit_account_id <> credit_account_id`),
]);

export const recurringEntryRuns = pgTable("recurring_entry_runs", {
  id: uuid().primaryKey().notNull(),
  recurring_id: uuid().notNull(),
  company_id: uuid().notNull(),
  period: text().notNull(),
  amount: numeric().notNull().$type<number>(),
  journal_entry_id: uuid().notNull(),
  created_by: uuid(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("recurring_entry_runs_period_key").using("btree", table.recurring_id.asc().nullsLast(), table.period.asc().nullsLast()),
  foreignKey({ columns: [table.recurring_id], foreignColumns: [recurringEntries.id], name: "recurring_entry_runs_recurring_id_fkey" }),
  foreignKey({ columns: [table.company_id], foreignColumns: [companies.id], name: "recurring_entry_runs_company_id_fkey" }),
  foreignKey({ columns: [table.journal_entry_id], foreignColumns: [journalEntries.id], name: "recurring_entry_runs_journal_entry_id_fkey" }),
  check("recurring_entry_runs_amount_check", sql`amount > (0)::numeric`),
]);

// العُهد: فلوس مع شخص (مدير فرع/مشتريات) بيصرف منها ويسوّيها بفواتير أو يرجّع الباقي.
export const custodyHolders = pgTable("custody_holders", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  company_id: uuid().notNull(),
  name: text().notNull(),
  branch_id: uuid(),
  /** حساب العهدة في الدليل (مثلا 1.1.7.2 عهدة مديري الفروع) */
  account_id: uuid().notNull(),
  is_active: boolean().default(true).notNull(),
  notes: text(),
  created_by: uuid(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  foreignKey({ columns: [table.company_id], foreignColumns: [companies.id], name: "custody_holders_company_id_fkey" }),
  foreignKey({ columns: [table.branch_id], foreignColumns: [branches.id], name: "custody_holders_branch_id_fkey" }),
  foreignKey({ columns: [table.account_id], foreignColumns: [accounts.id], name: "custody_holders_account_id_fkey" }),
  foreignKey({ columns: [table.created_by], foreignColumns: [users.id], name: "custody_holders_created_by_fkey" }),
]);

export const custodyTransactions = pgTable("custody_transactions", {
  id: uuid().primaryKey().notNull(),
  company_id: uuid().notNull(),
  holder_id: uuid().notNull(),
  kind: text().notNull(),
  tx_date: localDate().notNull(),
  amount: numeric().notNull().$type<number>(),
  /** الخزنة/البنك في الصرف والرد */
  cash_account_id: uuid(),
  description: text(),
  journal_entry_id: uuid().notNull(),
  status: text().default('ACTIVE').notNull(),
  voided_by: uuid(),
  voided_at: timestamp({ withTimezone: true, mode: "date" }),
  void_reason: text(),
  created_by: uuid(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("idx_custody_transactions_holder").using("btree", table.holder_id.asc().nullsLast(), table.tx_date.asc().nullsLast()),
  foreignKey({ columns: [table.company_id], foreignColumns: [companies.id], name: "custody_transactions_company_id_fkey" }),
  foreignKey({ columns: [table.holder_id], foreignColumns: [custodyHolders.id], name: "custody_transactions_holder_id_fkey" }),
  foreignKey({ columns: [table.cash_account_id], foreignColumns: [accounts.id], name: "custody_transactions_cash_account_id_fkey" }),
  foreignKey({ columns: [table.journal_entry_id], foreignColumns: [journalEntries.id], name: "custody_transactions_journal_entry_id_fkey" }),
  foreignKey({ columns: [table.created_by], foreignColumns: [users.id], name: "custody_transactions_created_by_fkey" }),
  foreignKey({ columns: [table.voided_by], foreignColumns: [users.id], name: "custody_transactions_voided_by_fkey" }),
  check("custody_transactions_kind_check", sql`kind = ANY (ARRAY['ISSUE'::text, 'SETTLE'::text, 'RETURN'::text])`),
  check("custody_transactions_status_check", sql`status = ANY (ARRAY['ACTIVE'::text, 'VOIDED'::text])`),
  check("custody_transactions_amount_check", sql`amount > (0)::numeric`),
]);

// تسوية البنك: سطور كشف الحساب (موجب = إيداع، سالب = سحب) ومطابقتها مع سطور القيود على حساب البنك.
export const bankStatementLines = pgTable("bank_statement_lines", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  company_id: uuid().notNull(),
  account_id: uuid().notNull(),
  line_date: localDate().notNull(),
  description: text(),
  reference: text(),
  amount: numeric().notNull().$type<number>(),
  matched_journal_line_id: uuid(),
  /** AUTO | MANUAL | POSTED (اتعمل له قيد من الكشف) */
  match_kind: text(),
  created_by: uuid(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("idx_bank_statement_lines_account_date").using("btree", table.account_id.asc().nullsLast(), table.line_date.asc().nullsLast()),
  uniqueIndex("bank_statement_lines_matched_line_key").using("btree", table.matched_journal_line_id.asc().nullsLast()).where(sql`matched_journal_line_id IS NOT NULL`),
  foreignKey({ columns: [table.company_id], foreignColumns: [companies.id], name: "bank_statement_lines_company_id_fkey" }),
  foreignKey({ columns: [table.account_id], foreignColumns: [accounts.id], name: "bank_statement_lines_account_id_fkey" }),
  foreignKey({ columns: [table.matched_journal_line_id], foreignColumns: [journalEntryLines.id], name: "bank_statement_lines_matched_journal_line_id_fkey" }),
  foreignKey({ columns: [table.created_by], foreignColumns: [users.id], name: "bank_statement_lines_created_by_fkey" }),
  check("bank_statement_lines_amount_check", sql`amount <> (0)::numeric`),
  check("bank_statement_lines_match_kind_check", sql`match_kind IS NULL OR match_kind = ANY (ARRAY['AUTO'::text, 'MANUAL'::text, 'POSTED'::text])`),
]);

export const bankStatementBalances = pgTable("bank_statement_balances", {
  company_id: uuid().notNull(),
  account_id: uuid().notNull(),
  period: text().notNull(),
  closing_balance: numeric().notNull().$type<number>(),
  updated_by: uuid(),
  updated_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  primaryKey({ columns: [table.account_id, table.period], name: "bank_statement_balances_pkey" }),
  foreignKey({ columns: [table.company_id], foreignColumns: [companies.id], name: "bank_statement_balances_company_id_fkey" }),
  foreignKey({ columns: [table.account_id], foreignColumns: [accounts.id], name: "bank_statement_balances_account_id_fkey" }),
  foreignKey({ columns: [table.updated_by], foreignColumns: [users.id], name: "bank_statement_balances_updated_by_fkey" }),
  check("bank_statement_balances_period_check", sql`period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
]);

// مصروفات مقدمة (اتدفعت قدام وبتتوزع على الشهور) ومستحقة (بتتحمّل كل شهر وتتدفع بعدين).
export const amortizationSchedules = pgTable("amortization_schedules", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  company_id: uuid().notNull(),
  kind: text().notNull(),
  name: text().notNull(),
  branch_id: uuid(),
  expense_account_id: uuid().notNull(),
  /** مقدم: حساب المصروفات المقدمة (أصل). مستحق: حساب المصروفات المستحقة (خصم) */
  balance_account_id: uuid().notNull(),
  total_amount: numeric().notNull().$type<number>(),
  start_period: text().notNull(),
  months: integer().notNull(),
  payment_entry_id: uuid(),
  settlement_entry_id: uuid(),
  status: text().default('ACTIVE').notNull(),
  notes: text(),
  created_by: uuid(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("idx_amortization_schedules_company").using("btree", table.company_id.asc().nullsLast()),
  foreignKey({ columns: [table.company_id], foreignColumns: [companies.id], name: "amortization_schedules_company_id_fkey" }),
  foreignKey({ columns: [table.branch_id], foreignColumns: [branches.id], name: "amortization_schedules_branch_id_fkey" }),
  foreignKey({ columns: [table.expense_account_id], foreignColumns: [accounts.id], name: "amortization_schedules_expense_account_id_fkey" }),
  foreignKey({ columns: [table.balance_account_id], foreignColumns: [accounts.id], name: "amortization_schedules_balance_account_id_fkey" }),
  foreignKey({ columns: [table.payment_entry_id], foreignColumns: [journalEntries.id], name: "amortization_schedules_payment_entry_id_fkey" }),
  foreignKey({ columns: [table.settlement_entry_id], foreignColumns: [journalEntries.id], name: "amortization_schedules_settlement_entry_id_fkey" }),
  foreignKey({ columns: [table.created_by], foreignColumns: [users.id], name: "amortization_schedules_created_by_fkey" }),
  check("amortization_schedules_kind_check", sql`kind = ANY (ARRAY['PREPAID'::text, 'ACCRUED'::text])`),
  check("amortization_schedules_status_check", sql`status = ANY (ARRAY['ACTIVE'::text, 'SETTLED'::text, 'CANCELLED'::text])`),
  check("amortization_schedules_amount_check", sql`total_amount > (0)::numeric AND months between 1 and 120`),
  check("amortization_schedules_period_check", sql`start_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
]);

export const amortizationRuns = pgTable("amortization_runs", {
  id: uuid().primaryKey().notNull(),
  schedule_id: uuid().notNull(),
  company_id: uuid().notNull(),
  period: text().notNull(),
  amount: numeric().notNull().$type<number>(),
  journal_entry_id: uuid().notNull(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("amortization_runs_period_key").using("btree", table.schedule_id.asc().nullsLast(), table.period.asc().nullsLast()),
  foreignKey({ columns: [table.schedule_id], foreignColumns: [amortizationSchedules.id], name: "amortization_runs_schedule_id_fkey" }),
  foreignKey({ columns: [table.company_id], foreignColumns: [companies.id], name: "amortization_runs_company_id_fkey" }),
  foreignKey({ columns: [table.journal_entry_id], foreignColumns: [journalEntries.id], name: "amortization_runs_journal_entry_id_fkey" }),
  check("amortization_runs_amount_check", sql`amount > (0)::numeric`),
]);

// ضرايب الخصم والتحصيل تحت حساب (نموذج 41):
// WITHHELD_FROM_SUPPLIER = خصمنا من مورد وبقت علينا للمصلحة، WITHHELD_BY_CUSTOMER = عميل خصم مننا (لينا عند المصلحة)، PAYMENT = سداد للمصلحة.
export const withholdingTaxDocuments = pgTable("withholding_tax_documents", {
  id: uuid().primaryKey().notNull(),
  company_id: uuid().notNull(),
  kind: text().notNull(),
  doc_date: localDate().notNull(),
  quarter: text().notNull(),
  document_number: text(),
  party_name: text(),
  tax_registration_number: text(),
  supplier_id: uuid(),
  credit_customer_id: uuid(),
  credit_customer_document_id: uuid(),
  branch_id: uuid(),
  base_amount: numeric().default('0').notNull().$type<number>(),
  rate: numeric().$type<number>(),
  tax_amount: numeric().notNull().$type<number>(),
  counter_account_id: uuid().notNull(),
  journal_entry_id: uuid().notNull(),
  status: text().default('ACTIVE').notNull(),
  voided_by: uuid(),
  voided_at: timestamp({ withTimezone: true, mode: "date" }),
  void_reason: text(),
  notes: text(),
  created_by: uuid(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("idx_wht_documents_company_quarter").using("btree", table.company_id.asc().nullsLast(), table.quarter.asc().nullsLast()),
  foreignKey({ columns: [table.company_id], foreignColumns: [companies.id], name: "wht_documents_company_id_fkey" }),
  foreignKey({ columns: [table.branch_id], foreignColumns: [branches.id], name: "wht_documents_branch_id_fkey" }),
  foreignKey({ columns: [table.credit_customer_id], foreignColumns: [creditCustomers.id], name: "wht_documents_credit_customer_id_fkey" }),
  foreignKey({ columns: [table.counter_account_id], foreignColumns: [accounts.id], name: "wht_documents_counter_account_id_fkey" }),
  foreignKey({ columns: [table.journal_entry_id], foreignColumns: [journalEntries.id], name: "wht_documents_journal_entry_id_fkey" }),
  foreignKey({ columns: [table.created_by], foreignColumns: [users.id], name: "wht_documents_created_by_fkey" }),
  foreignKey({ columns: [table.voided_by], foreignColumns: [users.id], name: "wht_documents_voided_by_fkey" }),
  check("wht_documents_kind_check", sql`kind = ANY (ARRAY['WITHHELD_FROM_SUPPLIER'::text, 'WITHHELD_BY_CUSTOMER'::text, 'PAYMENT'::text])`),
  check("wht_documents_status_check", sql`status = ANY (ARRAY['ACTIVE'::text, 'VOIDED'::text])`),
  check("wht_documents_quarter_check", sql`quarter ~ '^[0-9]{4}-Q[1-4]$'`),
  check("wht_documents_amounts_check", sql`tax_amount > (0)::numeric AND base_amount >= (0)::numeric`),
]);

// عملاء الآجل (شركات، حفلات، تعاقدات): بيشتروا دلوقتي ويدفعوا بعدين.
export const creditCustomers = pgTable("credit_customers", {
  id: uuid().defaultRandom().primaryKey().notNull(),
  company_id: uuid().notNull(),
  name: text().notNull(),
  phone: text(),
  tax_registration_number: text(),
  address: text(),
  credit_limit: numeric().$type<number>(),
  payment_terms_days: integer().default(30).notNull(),
  account_id: uuid().notNull(),
  is_active: boolean().default(true).notNull(),
  notes: text(),
  created_by: uuid(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  unique("credit_customers_company_name_key").on(table.company_id, table.name),
  foreignKey({ columns: [table.company_id], foreignColumns: [companies.id], name: "credit_customers_company_id_fkey" }),
  foreignKey({ columns: [table.account_id], foreignColumns: [accounts.id], name: "credit_customers_account_id_fkey" }),
  foreignKey({ columns: [table.created_by], foreignColumns: [users.id], name: "credit_customers_created_by_fkey" }),
  check("credit_customers_limit_check", sql`credit_limit IS NULL OR credit_limit >= (0)::numeric`),
  check("credit_customers_terms_check", sql`payment_terms_days >= 0`),
]);

// حركات عميل الآجل: فاتورة (عليه) / تحصيل (منه، وممكن يخصم ضريبة) / إشعار دائن (مرتجع أو خصم).
export const creditCustomerDocuments = pgTable("credit_customer_documents", {
  id: uuid().primaryKey().notNull(),
  company_id: uuid().notNull(),
  customer_id: uuid().notNull(),
  kind: text().notNull(),
  doc_date: localDate().notNull(),
  due_date: localDate(),
  document_number: text(),
  branch_id: uuid(),
  amount: numeric().notNull().$type<number>(),
  withholding_amount: numeric().default('0').notNull().$type<number>(),
  counter_account_id: uuid().notNull(),
  cost_center_id: uuid(),
  journal_entry_id: uuid().notNull(),
  status: text().default('ACTIVE').notNull(),
  voided_by: uuid(),
  voided_at: timestamp({ withTimezone: true, mode: "date" }),
  void_reason: text(),
  description: text(),
  created_by: uuid(),
  created_at: timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, (table) => [
  index("idx_credit_customer_documents_customer").using("btree", table.customer_id.asc().nullsLast(), table.doc_date.asc().nullsLast()),
  foreignKey({ columns: [table.company_id], foreignColumns: [companies.id], name: "credit_customer_documents_company_id_fkey" }),
  foreignKey({ columns: [table.customer_id], foreignColumns: [creditCustomers.id], name: "credit_customer_documents_customer_id_fkey" }),
  foreignKey({ columns: [table.branch_id], foreignColumns: [branches.id], name: "credit_customer_documents_branch_id_fkey" }),
  foreignKey({ columns: [table.counter_account_id], foreignColumns: [accounts.id], name: "credit_customer_documents_counter_account_id_fkey" }),
  foreignKey({ columns: [table.cost_center_id], foreignColumns: [costCenters.id], name: "credit_customer_documents_cost_center_id_fkey" }),
  foreignKey({ columns: [table.journal_entry_id], foreignColumns: [journalEntries.id], name: "credit_customer_documents_journal_entry_id_fkey" }),
  foreignKey({ columns: [table.created_by], foreignColumns: [users.id], name: "credit_customer_documents_created_by_fkey" }),
  foreignKey({ columns: [table.voided_by], foreignColumns: [users.id], name: "credit_customer_documents_voided_by_fkey" }),
  check("credit_customer_documents_kind_check", sql`kind = ANY (ARRAY['INVOICE'::text, 'RECEIPT'::text, 'CREDIT_NOTE'::text])`),
  check("credit_customer_documents_status_check", sql`status = ANY (ARRAY['ACTIVE'::text, 'VOIDED'::text])`),
  check("credit_customer_documents_amounts_check", sql`amount > (0)::numeric AND withholding_amount >= (0)::numeric AND withholding_amount < amount`),
]);
