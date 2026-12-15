-- المحاسب شغله على مستوى الشركة (تقفيل الشيفتات، قفل اليوم، التقارير) ومحتاج يختار الفرع؛ من غير branches.view
-- لستة الفروع كانت بترجع 403 فصفحة تقفيل الشيفتات بتفضل فاضية. قراءة أسماء الفروع بس - مش تعديلها.
INSERT INTO role_permissions (role, permission_key)
SELECT key, 'branches.view' FROM roles WHERE key = 'accountant'
ON CONFLICT DO NOTHING;
