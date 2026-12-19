CREATE TABLE "order_number_counters" (
	"branch_id" uuid NOT NULL,
	"series" text NOT NULL,
	"last_number" integer NOT NULL,
	CONSTRAINT "order_number_counters_pkey" PRIMARY KEY("branch_id","series")
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "order_number" integer;--> statement-breakpoint
ALTER TABLE "order_number_counters" ADD CONSTRAINT "order_number_counters_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- رقم الأوردر المسلسل: لكل فرع ولكل نوع طلب عدّاد لوحده، بيبدأ من 100 ولما يعدّي 500 يرجع 100.
-- AFTER INSERT بيشتغل بس لما الصف يتضاف فعلاً (مش في مسار ON CONFLICT DO UPDATE)، فتحديث حالة الأوردر ميستهلكش رقم.
CREATE OR REPLACE FUNCTION assign_order_number() RETURNS trigger AS $$
DECLARE next_number integer;
BEGIN
  IF NEW.order_number IS NOT NULL OR NEW.legacy_order_id IS NOT NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO order_number_counters (branch_id, series, last_number)
  VALUES (NEW.branch_id, NEW.order_type, 100)
  ON CONFLICT (branch_id, series) DO UPDATE
    SET last_number = CASE WHEN order_number_counters.last_number >= 500 THEN 100 ELSE order_number_counters.last_number + 1 END
  RETURNING last_number INTO next_number;
  UPDATE orders SET order_number = next_number WHERE id = NEW.id;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER orders_assign_order_number AFTER INSERT ON orders FOR EACH ROW EXECUTE FUNCTION assign_order_number();
