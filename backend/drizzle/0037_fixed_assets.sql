CREATE TABLE "fixed_asset_depreciation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asset_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"period" text NOT NULL,
	"months" integer DEFAULT 1 NOT NULL,
	"amount" numeric NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fixed_asset_depreciation_period_check" CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "fixed_asset_depreciation_amount_check" CHECK (amount > (0)::numeric),
	CONSTRAINT "fixed_asset_depreciation_months_check" CHECK (months > 0)
);
--> statement-breakpoint
CREATE TABLE "fixed_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"branch_id" uuid,
	"name" text NOT NULL,
	"asset_account_id" uuid NOT NULL,
	"acquisition_date" date NOT NULL,
	"cost" numeric NOT NULL,
	"salvage_value" numeric DEFAULT '0' NOT NULL,
	"useful_life_months" integer NOT NULL,
	"opening_accumulated" numeric DEFAULT '0' NOT NULL,
	"depreciation_start" date NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"acquisition_entry_id" uuid,
	"disposed_at" date,
	"disposal_proceeds" numeric,
	"disposal_entry_id" uuid,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fixed_assets_status_check" CHECK (status = ANY (ARRAY['ACTIVE'::text, 'DISPOSED'::text])),
	CONSTRAINT "fixed_assets_cost_check" CHECK (cost > (0)::numeric),
	CONSTRAINT "fixed_assets_salvage_check" CHECK (salvage_value >= (0)::numeric AND salvage_value < cost),
	CONSTRAINT "fixed_assets_life_check" CHECK (useful_life_months > 0),
	CONSTRAINT "fixed_assets_opening_check" CHECK (opening_accumulated >= (0)::numeric AND opening_accumulated <= cost - salvage_value)
);
--> statement-breakpoint
ALTER TABLE "fixed_asset_depreciation" ADD CONSTRAINT "fixed_asset_depreciation_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "public"."fixed_assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_asset_depreciation" ADD CONSTRAINT "fixed_asset_depreciation_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_asset_depreciation" ADD CONSTRAINT "fixed_asset_depreciation_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_asset_account_id_fkey" FOREIGN KEY ("asset_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_acquisition_entry_id_fkey" FOREIGN KEY ("acquisition_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_disposal_entry_id_fkey" FOREIGN KEY ("disposal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fixed_asset_depreciation_asset_period_key" ON "fixed_asset_depreciation" USING btree ("asset_id","period");--> statement-breakpoint
CREATE INDEX "idx_fixed_asset_depreciation_company_period" ON "fixed_asset_depreciation" USING btree ("company_id","period");--> statement-breakpoint
CREATE INDEX "idx_fixed_assets_company" ON "fixed_assets" USING btree ("company_id");