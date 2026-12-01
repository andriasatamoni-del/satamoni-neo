INSERT INTO permissions (key, group_key, group_label, label, sort_order) VALUES
	('inventory.opening_balance', 'inventory', 'المخزون', 'تسجيل وترحيل رصيد أول المدة للمخزون', 121),
	('inventory.opening_balance.reverse', 'inventory', 'المخزون', 'عكس رصيد أول المدة المترحّل', 122)
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role, permission_key)
SELECT r.key, p.key
FROM roles r
CROSS JOIN (VALUES ('inventory.opening_balance'), ('inventory.opening_balance.reverse')) AS p(key)
WHERE r.key = 'admin'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role, permission_key)
SELECT DISTINCT rp.role, 'inventory.opening_balance'
FROM role_permissions rp
JOIN roles r ON r.key = rp.role
WHERE rp.permission_key = 'inventory.items.manage' AND r.full_access = false
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO accounts (code, name, account_type, parent_account_id, is_active, is_system_account)
SELECT '3300', 'أرصدة افتتاحية', 'EQUITY', (SELECT id FROM accounts WHERE code = '3000'), true, true
ON CONFLICT (code) DO NOTHING;
