ALTER TABLE "cashier_shifts" ADD COLUMN "shortage_resolution" text;--> statement-breakpoint
ALTER TABLE "cashier_shifts" ADD COLUMN "shortage_purchase_id" uuid;--> statement-breakpoint
ALTER TABLE "cashier_shifts" ADD CONSTRAINT "cashier_shifts_shortage_purchase_id_fkey" FOREIGN KEY ("shortage_purchase_id") REFERENCES "public"."purchases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cashier_shifts" ADD CONSTRAINT "cashier_shifts_shortage_resolution_check" CHECK (shortage_resolution = ANY (ARRAY['CASHIER_ADVANCE'::text, 'PURCHASE'::text]));