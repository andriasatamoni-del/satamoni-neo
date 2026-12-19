CREATE TABLE "cost_centers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cost_centers_company_code_key" UNIQUE("company_id","code")
);
--> statement-breakpoint
CREATE TABLE "credit_customer_documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"doc_date" date NOT NULL,
	"due_date" date,
	"document_number" text,
	"branch_id" uuid,
	"amount" numeric NOT NULL,
	"withholding_amount" numeric DEFAULT '0' NOT NULL,
	"counter_account_id" uuid NOT NULL,
	"cost_center_id" uuid,
	"journal_entry_id" uuid NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"voided_by" uuid,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"description" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_customer_documents_kind_check" CHECK (kind = ANY (ARRAY['INVOICE'::text, 'RECEIPT'::text, 'CREDIT_NOTE'::text])),
	CONSTRAINT "credit_customer_documents_status_check" CHECK (status = ANY (ARRAY['ACTIVE'::text, 'VOIDED'::text])),
	CONSTRAINT "credit_customer_documents_amounts_check" CHECK (amount > (0)::numeric AND withholding_amount >= (0)::numeric AND withholding_amount < amount)
);
--> statement-breakpoint
CREATE TABLE "credit_customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"tax_registration_number" text,
	"address" text,
	"credit_limit" numeric,
	"payment_terms_days" integer DEFAULT 30 NOT NULL,
	"account_id" uuid NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_customers_company_name_key" UNIQUE("company_id","name"),
	CONSTRAINT "credit_customers_limit_check" CHECK (credit_limit IS NULL OR credit_limit >= (0)::numeric),
	CONSTRAINT "credit_customers_terms_check" CHECK (payment_terms_days >= 0)
);
--> statement-breakpoint
CREATE TABLE "withholding_tax_documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"doc_date" date NOT NULL,
	"quarter" text NOT NULL,
	"document_number" text,
	"party_name" text,
	"tax_registration_number" text,
	"supplier_id" uuid,
	"credit_customer_id" uuid,
	"credit_customer_document_id" uuid,
	"branch_id" uuid,
	"base_amount" numeric DEFAULT '0' NOT NULL,
	"rate" numeric,
	"tax_amount" numeric NOT NULL,
	"counter_account_id" uuid NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"voided_by" uuid,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wht_documents_kind_check" CHECK (kind = ANY (ARRAY['WITHHELD_FROM_SUPPLIER'::text, 'WITHHELD_BY_CUSTOMER'::text, 'PAYMENT'::text])),
	CONSTRAINT "wht_documents_status_check" CHECK (status = ANY (ARRAY['ACTIVE'::text, 'VOIDED'::text])),
	CONSTRAINT "wht_documents_quarter_check" CHECK (quarter ~ '^[0-9]{4}-Q[1-4]$'),
	CONSTRAINT "wht_documents_amounts_check" CHECK (tax_amount > (0)::numeric AND base_amount >= (0)::numeric)
);
--> statement-breakpoint
ALTER TABLE "journal_entry_lines" ADD COLUMN "cost_center_id" uuid;--> statement-breakpoint
ALTER TABLE "cost_centers" ADD CONSTRAINT "cost_centers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_centers" ADD CONSTRAINT "cost_centers_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_customer_documents" ADD CONSTRAINT "credit_customer_documents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_customer_documents" ADD CONSTRAINT "credit_customer_documents_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."credit_customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_customer_documents" ADD CONSTRAINT "credit_customer_documents_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_customer_documents" ADD CONSTRAINT "credit_customer_documents_counter_account_id_fkey" FOREIGN KEY ("counter_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_customer_documents" ADD CONSTRAINT "credit_customer_documents_cost_center_id_fkey" FOREIGN KEY ("cost_center_id") REFERENCES "public"."cost_centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_customer_documents" ADD CONSTRAINT "credit_customer_documents_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_customer_documents" ADD CONSTRAINT "credit_customer_documents_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_customer_documents" ADD CONSTRAINT "credit_customer_documents_voided_by_fkey" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_customers" ADD CONSTRAINT "credit_customers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_customers" ADD CONSTRAINT "credit_customers_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_customers" ADD CONSTRAINT "credit_customers_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withholding_tax_documents" ADD CONSTRAINT "wht_documents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withholding_tax_documents" ADD CONSTRAINT "wht_documents_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withholding_tax_documents" ADD CONSTRAINT "wht_documents_credit_customer_id_fkey" FOREIGN KEY ("credit_customer_id") REFERENCES "public"."credit_customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withholding_tax_documents" ADD CONSTRAINT "wht_documents_counter_account_id_fkey" FOREIGN KEY ("counter_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withholding_tax_documents" ADD CONSTRAINT "wht_documents_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withholding_tax_documents" ADD CONSTRAINT "wht_documents_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withholding_tax_documents" ADD CONSTRAINT "wht_documents_voided_by_fkey" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_credit_customer_documents_customer" ON "credit_customer_documents" USING btree ("customer_id","doc_date");--> statement-breakpoint
CREATE INDEX "idx_wht_documents_company_quarter" ON "withholding_tax_documents" USING btree ("company_id","quarter");--> statement-breakpoint
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_cost_center_id_fkey" FOREIGN KEY ("cost_center_id") REFERENCES "public"."cost_centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_journal_entry_lines_cost_center" ON "journal_entry_lines" USING btree ("cost_center_id") WHERE cost_center_id IS NOT NULL;