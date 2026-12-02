INSERT INTO permissions (key, group_key, group_label, label, sort_order)
VALUES
  ('orders.callcenter.create', 'orders', 'الطلبات والبيع', 'شاشة الكول سنتر: تسجيل طلبات التليفون وتوجيهها للفروع', 121),
  ('orders.delivery_fee.override', 'orders', 'الطلبات والبيع', 'تعديل رسوم التوصيل في الطلب', 122),
  ('delivery_areas.manage', 'branches', 'الفروع', 'إدارة مناطق التوصيل ورسومها والفرع اللي بيغطيها', 123)
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role, permission_key)
SELECT v.role, v.permission_key
FROM (VALUES
  ('admin', 'orders.callcenter.create'),
  ('admin', 'orders.delivery_fee.override'),
  ('admin', 'delivery_areas.manage'),
  ('callcenter', 'orders.callcenter.create')
) AS v(role, permission_key)
JOIN roles r ON r.key = v.role
ON CONFLICT DO NOTHING;
