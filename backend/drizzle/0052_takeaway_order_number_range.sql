-- مسلسل التيك أواي بقى 1001 → 1500 ويرجع من الأول، علشان ميتلخبطش مع الدليفري والصالة (100 → 500)
CREATE OR REPLACE FUNCTION assign_order_number() RETURNS trigger AS $$
DECLARE
  next_number integer;
  first_number integer := CASE WHEN NEW.order_type = 'takeaway' THEN 1001 ELSE 100 END;
  last_allowed integer := CASE WHEN NEW.order_type = 'takeaway' THEN 1500 ELSE 500 END;
BEGIN
  IF NEW.order_number IS NOT NULL OR NEW.legacy_order_id IS NOT NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO order_number_counters (branch_id, series, last_number)
  VALUES (NEW.branch_id, NEW.order_type, first_number)
  ON CONFLICT (branch_id, series) DO UPDATE
    SET last_number = CASE
      WHEN order_number_counters.last_number >= last_allowed OR order_number_counters.last_number < first_number THEN first_number
      ELSE order_number_counters.last_number + 1
    END
  RETURNING last_number INTO next_number;
  UPDATE orders SET order_number = next_number WHERE id = NEW.id;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- أوردرات التيك أواي المفتوحة اللي خدت رقم من المسلسل القديم بتاخد رقم جديد من 1001
DO $$
DECLARE
  r record;
  next_number integer;
BEGIN
  FOR r IN
    SELECT id, branch_id FROM orders
    WHERE order_type = 'takeaway' AND status = 'preparing' AND legacy_order_id IS NULL
      AND (order_number IS NULL OR order_number < 1001)
    ORDER BY created_at, id
  LOOP
    INSERT INTO order_number_counters (branch_id, series, last_number)
    VALUES (r.branch_id, 'takeaway', 1001)
    ON CONFLICT (branch_id, series) DO UPDATE
      SET last_number = CASE
        WHEN order_number_counters.last_number >= 1500 OR order_number_counters.last_number < 1001 THEN 1001
        ELSE order_number_counters.last_number + 1
      END
    RETURNING last_number INTO next_number;
    UPDATE orders SET order_number = next_number WHERE id = r.id;
  END LOOP;
END $$;
