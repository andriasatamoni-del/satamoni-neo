CREATE TABLE "amortization_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"schedule_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"period" text NOT NULL,
	"amount" numeric NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "amortization_runs_amount_check" CHECK (amount > (0)::numeric)
);
--> statement-breakpoint
CREATE TABLE "amortization_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"branch_id" uuid,
	"expense_account_id" uuid NOT NULL,
	"balance_account_id" uuid NOT NULL,
	"total_amount" numeric NOT NULL,
	"start_period" text NOT NULL,
	"months" integer NOT NULL,
	"payment_entry_id" uuid,
	"settlement_entry_id" uuid,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "amortization_schedules_kind_check" CHECK (kind = ANY (ARRAY['PREPAID'::text, 'ACCRUED'::text])),
	CONSTRAINT "amortization_schedules_status_check" CHECK (status = ANY (ARRAY['ACTIVE'::text, 'SETTLED'::text, 'CANCELLED'::text])),
	CONSTRAINT "amortization_schedules_amount_check" CHECK (total_amount > (0)::numeric AND months between 1 and 120),
	CONSTRAINT "amortization_schedules_period_check" CHECK (start_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "bank_statement_balances" (
	"company_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"period" text NOT NULL,
	"closing_balance" numeric NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_statement_balances_pkey" PRIMARY KEY("account_id","period"),
	CONSTRAINT "bank_statement_balances_period_check" CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "bank_statement_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"line_date" date NOT NULL,
	"description" text,
	"reference" text,
	"amount" numeric NOT NULL,
	"matched_journal_line_id" uuid,
	"match_kind" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_statement_lines_amount_check" CHECK (amount <> (0)::numeric),
	CONSTRAINT "bank_statement_lines_match_kind_check" CHECK (match_kind IS NULL OR match_kind = ANY (ARRAY['AUTO'::text, 'MANUAL'::text, 'POSTED'::text]))
);
--> statement-breakpoint
CREATE TABLE "custody_holders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"branch_id" uuid,
	"account_id" uuid NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "custody_transactions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"holder_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"tx_date" date NOT NULL,
	"amount" numeric NOT NULL,
	"cash_account_id" uuid,
	"description" text,
	"journal_entry_id" uuid NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"voided_by" uuid,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "custody_transactions_kind_check" CHECK (kind = ANY (ARRAY['ISSUE'::text, 'SETTLE'::text, 'RETURN'::text])),
	CONSTRAINT "custody_transactions_status_check" CHECK (status = ANY (ARRAY['ACTIVE'::text, 'VOIDED'::text])),
	CONSTRAINT "custody_transactions_amount_check" CHECK (amount > (0)::numeric)
);
--> statement-breakpoint
CREATE TABLE "recurring_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"branch_id" uuid,
	"debit_account_id" uuid NOT NULL,
	"credit_account_id" uuid NOT NULL,
	"amount" numeric NOT NULL,
	"variable_amount" boolean DEFAULT false NOT NULL,
	"day_of_month" integer DEFAULT 1 NOT NULL,
	"start_period" text NOT NULL,
	"end_period" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recurring_entries_amount_check" CHECK (amount >= (0)::numeric),
	CONSTRAINT "recurring_entries_day_check" CHECK (day_of_month between 1 and 28),
	CONSTRAINT "recurring_entries_period_check" CHECK (start_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND (end_period IS NULL OR (end_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND end_period >= start_period))),
	CONSTRAINT "recurring_entries_accounts_check" CHECK (debit_account_id <> credit_account_id)
);
--> statement-breakpoint
CREATE TABLE "recurring_entry_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"recurring_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"period" text NOT NULL,
	"amount" numeric NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recurring_entry_runs_amount_check" CHECK (amount > (0)::numeric)
);
--> statement-breakpoint
ALTER TABLE "amortization_runs" ADD CONSTRAINT "amortization_runs_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "public"."amortization_schedules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amortization_runs" ADD CONSTRAINT "amortization_runs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amortization_runs" ADD CONSTRAINT "amortization_runs_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amortization_schedules" ADD CONSTRAINT "amortization_schedules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amortization_schedules" ADD CONSTRAINT "amortization_schedules_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amortization_schedules" ADD CONSTRAINT "amortization_schedules_expense_account_id_fkey" FOREIGN KEY ("expense_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amortization_schedules" ADD CONSTRAINT "amortization_schedules_balance_account_id_fkey" FOREIGN KEY ("balance_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amortization_schedules" ADD CONSTRAINT "amortization_schedules_payment_entry_id_fkey" FOREIGN KEY ("payment_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amortization_schedules" ADD CONSTRAINT "amortization_schedules_settlement_entry_id_fkey" FOREIGN KEY ("settlement_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amortization_schedules" ADD CONSTRAINT "amortization_schedules_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_balances" ADD CONSTRAINT "bank_statement_balances_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_balances" ADD CONSTRAINT "bank_statement_balances_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_balances" ADD CONSTRAINT "bank_statement_balances_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_matched_journal_line_id_fkey" FOREIGN KEY ("matched_journal_line_id") REFERENCES "public"."journal_entry_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_holders" ADD CONSTRAINT "custody_holders_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_holders" ADD CONSTRAINT "custody_holders_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_holders" ADD CONSTRAINT "custody_holders_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_holders" ADD CONSTRAINT "custody_holders_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_transactions" ADD CONSTRAINT "custody_transactions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_transactions" ADD CONSTRAINT "custody_transactions_holder_id_fkey" FOREIGN KEY ("holder_id") REFERENCES "public"."custody_holders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_transactions" ADD CONSTRAINT "custody_transactions_cash_account_id_fkey" FOREIGN KEY ("cash_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_transactions" ADD CONSTRAINT "custody_transactions_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_transactions" ADD CONSTRAINT "custody_transactions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_transactions" ADD CONSTRAINT "custody_transactions_voided_by_fkey" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_entries" ADD CONSTRAINT "recurring_entries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_entries" ADD CONSTRAINT "recurring_entries_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_entries" ADD CONSTRAINT "recurring_entries_debit_account_id_fkey" FOREIGN KEY ("debit_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_entries" ADD CONSTRAINT "recurring_entries_credit_account_id_fkey" FOREIGN KEY ("credit_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_entries" ADD CONSTRAINT "recurring_entries_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_entry_runs" ADD CONSTRAINT "recurring_entry_runs_recurring_id_fkey" FOREIGN KEY ("recurring_id") REFERENCES "public"."recurring_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_entry_runs" ADD CONSTRAINT "recurring_entry_runs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_entry_runs" ADD CONSTRAINT "recurring_entry_runs_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "amortization_runs_period_key" ON "amortization_runs" USING btree ("schedule_id","period");--> statement-breakpoint
CREATE INDEX "idx_amortization_schedules_company" ON "amortization_schedules" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "idx_bank_statement_lines_account_date" ON "bank_statement_lines" USING btree ("account_id","line_date");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_statement_lines_matched_line_key" ON "bank_statement_lines" USING btree ("matched_journal_line_id") WHERE matched_journal_line_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_custody_transactions_holder" ON "custody_transactions" USING btree ("holder_id","tx_date");--> statement-breakpoint
CREATE INDEX "idx_recurring_entries_company" ON "recurring_entries" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "recurring_entry_runs_period_key" ON "recurring_entry_runs" USING btree ("recurring_id","period");