ALTER TABLE "cost_centers" ADD COLUMN "branch_id" uuid;--> statement-breakpoint
ALTER TABLE "cost_centers" ADD CONSTRAINT "cost_centers_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_cost_centers_branch" ON "cost_centers" USING btree ("branch_id") WHERE branch_id IS NOT NULL;