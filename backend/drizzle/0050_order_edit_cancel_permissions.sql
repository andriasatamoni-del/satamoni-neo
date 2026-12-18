-- تعديل الأوردر للكاشير والكول سنتر (من غير إلغاء)، والإلغاء للمحاسب. مدير الفرع والأدمن فضل معاهم الاتنين عن طريق orders.manage.
INSERT INTO permissions (key, group_key, group_label, label, sort_order) VALUES
	('orders.edit', 'orders', 'الطلبات والبيع', 'تعديل الطلبات (شيل/زوّد أصناف من غير إلغاء)', 45),
	('orders.cancel', 'orders', 'الطلبات والبيع', 'إلغاء الطلبات', 46)
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role, permission_key)
SELECT r.key, 'orders.edit'
FROM roles r
WHERE r.key IN ('admin', 'branch_manager', 'cashier', 'callcenter') OR r.full_access
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role, permission_key)
SELECT r.key, p.key
FROM roles r
CROSS JOIN (VALUES ('orders.cancel'), ('orders.view')) AS p(key)
WHERE r.key IN ('admin', 'branch_manager', 'accountant') OR r.full_access
ON CONFLICT DO NOTHING;
