ALTER TABLE "cash_drawer_entries" ADD COLUMN "lines" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "cash_drawer_entries" ADD COLUMN "vendor_name" text;--> statement-breakpoint
ALTER TABLE "cash_drawer_entries" ADD COLUMN "invoice_number" text;