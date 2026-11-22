INSERT INTO permissions (key, group_key, group_label, label, sort_order)
VALUES ('shifts.reconcile', 'shifts', 'شيفتات الكاشير', 'تقفيل ومطابقة حسابات الشيفت وتسجيل العجز على الكاشير', 120)
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role, permission_key)
SELECT key, 'shifts.reconcile' FROM roles WHERE key IN ('admin', 'accountant')
ON CONFLICT DO NOTHING;
