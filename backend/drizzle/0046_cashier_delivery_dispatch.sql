-- الكاشير بيخرّج أوردرات الدليفري مع الطيار ويحصّل منه: محتاج يشوف السائقين ويحوّل الطلب لسائق ويحدّث حالته.
-- إضافة/تعديل السائقين نفسهم فضلت لمدير الفرع والأدمن.
INSERT INTO role_permissions (role, permission_key)
SELECT r.key, p.key
FROM roles r
CROSS JOIN (VALUES ('delivery.drivers.view'), ('delivery.assignments.view'), ('delivery.assignments.manage')) AS p(key)
WHERE r.key = 'cashier'
  AND EXISTS (SELECT 1 FROM permissions WHERE permissions.key = p.key)
ON CONFLICT DO NOTHING;
