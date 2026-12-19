CREATE TABLE "company_posting_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"role" text NOT NULL,
	"branch_id" uuid,
	"account_id" uuid NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"name_en" text,
	"legal_name" text,
	"tax_registration_number" text,
	"commercial_register" text,
	"tax_office" text,
	"address" text,
	"phone" text,
	"vat_registered" boolean DEFAULT false NOT NULL,
	"default_intercompany_markup_pct" numeric DEFAULT '0' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companies_code_key" UNIQUE("code"),
	CONSTRAINT "companies_markup_check" CHECK (default_intercompany_markup_pct >= (0)::numeric)
);
--> statement-breakpoint
INSERT INTO "companies" ("id", "code", "name", "name_en", "vat_registered", "default_intercompany_markup_pct", "is_default")
VALUES
	('00000000-0000-4000-8000-00000000c001', 'satamoni', 'شركة مطاعم ستاموني', 'Satamoni Restaurants', false, 0, true),
	('00000000-0000-4000-8000-00000000c002', 'vanda_trade', 'فاندا تريد', 'Vanda Trade', false, 10, false);
--> statement-breakpoint
ALTER TABLE "accounts" DROP CONSTRAINT "accounts_code_key";--> statement-breakpoint
ALTER TABLE "fiscal_year_closings" DROP CONSTRAINT "fiscal_year_closings_year_key";--> statement-breakpoint
ALTER TABLE "expense_categories" DROP CONSTRAINT "expense_categories_name_key";--> statement-breakpoint
ALTER TABLE "suppliers" DROP CONSTRAINT "suppliers_name_key";--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "company_id" uuid DEFAULT '00000000-0000-4000-8000-00000000c001' NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "name_en" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "normal_balance" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "is_postable" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "fiscal_year_closings" ADD COLUMN "company_id" uuid DEFAULT '00000000-0000-4000-8000-00000000c001' NOT NULL;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD COLUMN "company_id" uuid DEFAULT '00000000-0000-4000-8000-00000000c001' NOT NULL;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "company_id" uuid DEFAULT '00000000-0000-4000-8000-00000000c001' NOT NULL;--> statement-breakpoint
ALTER TABLE "expense_categories" ADD COLUMN "company_id" uuid DEFAULT '00000000-0000-4000-8000-00000000c001' NOT NULL;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "company_id" uuid DEFAULT '00000000-0000-4000-8000-00000000c001' NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "company_id" uuid DEFAULT '00000000-0000-4000-8000-00000000c001' NOT NULL;--> statement-breakpoint
ALTER TABLE "treasuries" ADD COLUMN "company_id" uuid DEFAULT '00000000-0000-4000-8000-00000000c001' NOT NULL;--> statement-breakpoint
ALTER TABLE "company_posting_accounts" ADD CONSTRAINT "company_posting_accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_posting_accounts" ADD CONSTRAINT "company_posting_accounts_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_posting_accounts" ADD CONSTRAINT "company_posting_accounts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_posting_accounts" ADD CONSTRAINT "company_posting_accounts_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_company_posting_accounts_company_role" ON "company_posting_accounts" USING btree ("company_id","role") WHERE (branch_id IS NULL);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_company_posting_accounts_branch_role" ON "company_posting_accounts" USING btree ("company_id","role","branch_id") WHERE (branch_id IS NOT NULL);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_companies_single_default" ON "companies" USING btree ("is_default") WHERE is_default;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_year_closings" ADD CONSTRAINT "fiscal_year_closings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treasuries" ADD CONSTRAINT "treasuries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_journal_entries_company_date" ON "journal_entries" USING btree ("company_id","entry_date");--> statement-breakpoint
CREATE INDEX "idx_branches_company" ON "branches" USING btree ("company_id");--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_company_code_key" UNIQUE("company_id","code");--> statement-breakpoint
ALTER TABLE "fiscal_year_closings" ADD CONSTRAINT "fiscal_year_closings_company_year_key" UNIQUE("company_id","year");--> statement-breakpoint
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_company_name_key" UNIQUE("company_id","name");--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_company_name_key" UNIQUE("company_id","name");--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_normal_balance_check" CHECK (normal_balance IS NULL OR normal_balance = ANY (ARRAY['DEBIT'::text, 'CREDIT'::text]));