-- طرق الدفع الأساسية للكاشير: كاش، فيزا، إنستاباي، محفظة.
-- بتتضاف بس لو مفيش طريقة دفع فعّالة من نفس النوع والقناة (علشان متتكررش مع الموجودة).
INSERT INTO payment_methods (name, kind, settlement_channel)
SELECT m.name, m.kind, m.channel
FROM (VALUES
  ('كاش', 'cash', NULL),
  ('فيزا', 'card_or_wallet', 'visa_pos'),
  ('إنستاباي', 'card_or_wallet', 'instapay'),
  ('محفظة', 'card_or_wallet', 'orange_cash')
) AS m(name, kind, channel)
WHERE NOT EXISTS (
  SELECT 1 FROM payment_methods p
  WHERE p.is_active AND p.kind = m.kind AND p.settlement_channel IS NOT DISTINCT FROM m.channel
);
