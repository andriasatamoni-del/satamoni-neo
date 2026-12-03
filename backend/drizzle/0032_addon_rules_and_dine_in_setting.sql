ALTER TABLE "menu_items" ADD COLUMN "addon_category_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "menu_items" ADD COLUMN "addon_size_label" text;--> statement-breakpoint
ALTER TABLE "pos_settings" ADD COLUMN "dine_in_enabled" boolean DEFAULT false NOT NULL;