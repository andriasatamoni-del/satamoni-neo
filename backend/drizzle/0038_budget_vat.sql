CREATE TABLE "budget_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"month" integer NOT NULL,
	"branch_id" uuid,
	"account_id" uuid NOT NULL,
	"amount" numeric NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_lines_month_check" CHECK (month between 1 and 12),
	CONSTRAINT "budget_lines_year_check" CHECK (year between 2000 and 2100)
);
--> statement-breakpoint
CREATE TABLE "vat_documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"branch_id" uuid,
	"kind" text NOT NULL,
	"doc_date" date NOT NULL,
	"period" text NOT NULL,
	"document_number" text,
	"party_name" text,
	"supplier_id" uuid,
	"net_amount" numeric DEFAULT '0' NOT NULL,
	"vat_amount" numeric NOT NULL,
	"rate" numeric,
	"counter_account_id" uuid NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"voided_by" uuid,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vat_documents_kind_check" CHECK (kind = ANY (ARRAY['SALE'::text, 'PURCHASE'::text, 'PAYMENT'::text])),
	CONSTRAINT "vat_documents_status_check" CHECK (status = ANY (ARRAY['ACTIVE'::text, 'VOIDED'::text])),
	CONSTRAINT "vat_documents_period_check" CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "vat_documents_amounts_check" CHECK (vat_amount > (0)::numeric AND net_amount >= (0)::numeric)
);
--> statement-breakpoint
ALTER TABLE "budget_lines" ADD CONSTRAINT "budget_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_lines" ADD CONSTRAINT "budget_lines_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_lines" ADD CONSTRAINT "budget_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_lines" ADD CONSTRAINT "budget_lines_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vat_documents" ADD CONSTRAINT "vat_documents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vat_documents" ADD CONSTRAINT "vat_documents_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vat_documents" ADD CONSTRAINT "vat_documents_counter_account_id_fkey" FOREIGN KEY ("counter_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vat_documents" ADD CONSTRAINT "vat_documents_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vat_documents" ADD CONSTRAINT "vat_documents_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vat_documents" ADD CONSTRAINT "vat_documents_voided_by_fkey" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "budget_lines_scope_key" ON "budget_lines" USING btree ("company_id","year",coalesce("branch_id", '00000000-0000-0000-0000-000000000000'::uuid),"account_id","month");--> statement-breakpoint
CREATE INDEX "idx_vat_documents_company_period" ON "vat_documents" USING btree ("company_id","period");