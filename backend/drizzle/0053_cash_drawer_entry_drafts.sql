-- مصروفات ومشتريات الكاشير بقت مسودة: الكاشير يسجّل/يعدّل/يمسح طول ما الشيفت مفتوح، والمحاسب يعتمد
-- (القيد المحاسبي ودخول المخزن بيحصلوا وقت الاعتماد). البنود القديمة اتقيّدت خلاص فبتتعلّم معتمدة.
ALTER TABLE "cash_drawer_entries" ADD COLUMN "status" text DEFAULT 'approved' NOT NULL;--> statement-breakpoint
ALTER TABLE "cash_drawer_entries" ALTER COLUMN "status" SET DEFAULT 'draft';--> statement-breakpoint
ALTER TABLE "cash_drawer_entries" ADD COLUMN "approved_by" uuid;--> statement-breakpoint
ALTER TABLE "cash_drawer_entries" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cash_drawer_entries" ADD COLUMN "updated_at" timestamp with time zone;--> statement-breakpoint
INSERT INTO permissions (key, group_key, group_label, label, sort_order)
SELECT 'shifts.approve_cash_entry', group_key, group_label, 'اعتماد مصروفات ومشتريات الكاشير', sort_order + 1
FROM permissions WHERE key = 'shifts.record_cash_entry'
ON CONFLICT (key) DO NOTHING;--> statement-breakpoint
INSERT INTO role_permissions (role, permission_key)
SELECT r.key, 'shifts.approve_cash_entry'
FROM roles r
WHERE r.key IN ('admin', 'accountant') OR r.full_access
ON CONFLICT DO NOTHING;
