ALTER TABLE "cashier_shifts" ADD COLUMN "reconciliation_status" text DEFAULT 'PENDING' NOT NULL;--> statement-breakpoint
ALTER TABLE "cashier_shifts" ADD COLUMN "reconciled_by" uuid;--> statement-breakpoint
ALTER TABLE "cashier_shifts" ADD COLUMN "reconciled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cashier_shifts" ADD COLUMN "reconciliation_notes" text;--> statement-breakpoint
ALTER TABLE "cashier_shifts" ADD COLUMN "shortage_amount" numeric DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "cashier_shifts" ADD COLUMN "shortage_adjustment_id" uuid;--> statement-breakpoint
ALTER TABLE "cashier_shifts" ADD CONSTRAINT "cashier_shifts_reconciled_by_fkey" FOREIGN KEY ("reconciled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cashier_shifts" ADD CONSTRAINT "cashier_shifts_shortage_adjustment_id_fkey" FOREIGN KEY ("shortage_adjustment_id") REFERENCES "public"."payroll_adjustments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_cashier_shifts_branch_reconciliation" ON "cashier_shifts" USING btree ("branch_id","reconciliation_status");--> statement-breakpoint
ALTER TABLE "cashier_shifts" ADD CONSTRAINT "cashier_shifts_reconciliation_status_check" CHECK (reconciliation_status = ANY (ARRAY['PENDING'::text, 'RECONCILED'::text]));--> statement-breakpoint
ALTER TABLE "cashier_shifts" ADD CONSTRAINT "cashier_shifts_shortage_amount_check" CHECK (shortage_amount >= (0)::numeric);