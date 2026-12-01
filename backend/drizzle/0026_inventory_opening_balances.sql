CREATE TABLE "opening_balance_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"opening_balance_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"inventory_item_id" uuid NOT NULL,
	"quantity" numeric NOT NULL,
	"unit_cost" numeric NOT NULL,
	"total_value" numeric NOT NULL,
	"is_effective" boolean DEFAULT false NOT NULL,
	"movement_id" uuid,
	"reversal_movement_id" uuid,
	CONSTRAINT "opening_balance_lines_document_item_key" UNIQUE("opening_balance_id","inventory_item_id"),
	CONSTRAINT "opening_balance_lines_quantity_check" CHECK (quantity >= (0)::numeric),
	CONSTRAINT "opening_balance_lines_unit_cost_check" CHECK (unit_cost >= (0)::numeric)
);
--> statement-breakpoint
CREATE TABLE "opening_balances" (
	"id" uuid PRIMARY KEY NOT NULL,
	"branch_id" uuid NOT NULL,
	"balance_date" date NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"notes" text,
	"total_value" numeric DEFAULT '0' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"posted_by" uuid,
	"posted_at" timestamp with time zone,
	"reversed_by" uuid,
	"reversed_at" timestamp with time zone,
	"reversal_reason" text,
	CONSTRAINT "opening_balances_status_check" CHECK (status = ANY (ARRAY['DRAFT'::text, 'POSTED'::text, 'REVERSED'::text])),
	CONSTRAINT "opening_balances_total_value_check" CHECK (total_value >= (0)::numeric)
);
--> statement-breakpoint
ALTER TABLE "opening_balance_lines" ADD CONSTRAINT "opening_balance_lines_opening_balance_id_fkey" FOREIGN KEY ("opening_balance_id") REFERENCES "public"."opening_balances"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balance_lines" ADD CONSTRAINT "opening_balance_lines_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balance_lines" ADD CONSTRAINT "opening_balance_lines_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "public"."inventory_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balance_lines" ADD CONSTRAINT "opening_balance_lines_movement_id_fkey" FOREIGN KEY ("movement_id") REFERENCES "public"."stock_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balance_lines" ADD CONSTRAINT "opening_balance_lines_reversal_movement_id_fkey" FOREIGN KEY ("reversal_movement_id") REFERENCES "public"."stock_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balances" ADD CONSTRAINT "opening_balances_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balances" ADD CONSTRAINT "opening_balances_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balances" ADD CONSTRAINT "opening_balances_posted_by_fkey" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balances" ADD CONSTRAINT "opening_balances_reversed_by_fkey" FOREIGN KEY ("reversed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_opening_balance_lines_document" ON "opening_balance_lines" USING btree ("opening_balance_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_opening_balance_lines_effective_item" ON "opening_balance_lines" USING btree ("branch_id","inventory_item_id") WHERE is_effective;--> statement-breakpoint
CREATE INDEX "idx_opening_balances_branch_status" ON "opening_balances" USING btree ("branch_id","status");