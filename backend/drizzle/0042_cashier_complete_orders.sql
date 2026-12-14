-- الكاشير يقدر يسلّم/يقفل الطلب من غير ما يقدر يلغيه (الإلغاء فضل على orders.manage)
INSERT INTO permissions (key, group_key, group_label, label, sort_order) VALUES
	('orders.complete', 'orders', 'الطلبات والبيع', 'تسليم وإقفال الطلبات (من غير إلغاء)', 44)
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role, permission_key)
SELECT DISTINCT rp.role, 'orders.complete'
FROM role_permissions rp
WHERE rp.permission_key IN ('orders.manage', 'orders.create')
  AND rp.role IN (SELECT key FROM roles WHERE key IN ('admin', 'branch_manager', 'cashier') OR full_access)
ON CONFLICT DO NOTHING;
