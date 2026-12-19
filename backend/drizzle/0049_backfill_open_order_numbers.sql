-- الأوردرات المفتوحة اللي اتعملت قبل الترقيم (0047) تاخد رقم مسلسل بنفس العدّاد، بترتيب وقت الطلب.
-- الأوردرات المقفولة القديمة بتفضل من غير رقم.
DO $$
DECLARE o record; next_number integer;
BEGIN
  FOR o IN
    SELECT id, branch_id, order_type FROM orders
    WHERE order_number IS NULL AND legacy_order_id IS NULL AND status IN ('preparing', 'out_for_delivery')
    ORDER BY created_at, id
  LOOP
    INSERT INTO order_number_counters (branch_id, series, last_number)
    VALUES (o.branch_id, o.order_type, 100)
    ON CONFLICT (branch_id, series) DO UPDATE
      SET last_number = CASE WHEN order_number_counters.last_number >= 500 THEN 100 ELSE order_number_counters.last_number + 1 END
    RETURNING last_number INTO next_number;
    UPDATE orders SET order_number = next_number WHERE id = o.id;
  END LOOP;
END $$;
