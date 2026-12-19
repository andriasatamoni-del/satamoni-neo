-- خزينة الفرع الرئيسية هي نقدية الفرع: نربط دور "النقدية" لكل فرع بحساب خزينته (لو الفرع مالوش ربط خاص بيه)،
-- ونحط حسابات الخزن والبنوك اللي في أول مستوى تحت أب حساب النقدية بدل ما تبقى معلّقة في الشجرة.
INSERT INTO company_posting_accounts (company_id, role, branch_id, account_id)
SELECT a.company_id, 'cash', t.branch_id, t.account_id
FROM treasuries t
JOIN accounts a ON a.id = t.account_id
WHERE t.kind = 'MAIN'
  AND t.branch_id IS NOT NULL
  AND a.is_active
  AND NOT EXISTS (
    SELECT 1 FROM company_posting_accounts m
    WHERE m.company_id = a.company_id AND m.role = 'cash' AND m.branch_id = t.branch_id
  )
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE accounts a
SET parent_account_id = p.parent_id
FROM (
  SELECT c.id AS company_id,
    COALESCE(
      (SELECT ca.parent_account_id FROM company_posting_accounts m JOIN accounts ca ON ca.id = m.account_id
        WHERE m.company_id = c.id AND m.role = 'cash' AND m.branch_id IS NULL LIMIT 1),
      (SELECT la.parent_account_id FROM accounts la WHERE la.company_id = c.id AND la.code = '1100' AND la.is_active LIMIT 1),
      (SELECT na.id FROM accounts na WHERE na.company_id = c.id AND na.code = '1.1.1' LIMIT 1)
    ) AS parent_id
  FROM companies c
) p
WHERE a.company_id = p.company_id
  AND p.parent_id IS NOT NULL
  AND a.parent_account_id IS NULL
  AND a.id IN (SELECT account_id FROM treasuries);
--> statement-breakpoint
-- ربط حساب خاص بفرع مالوش معنى من غير الفرع: يتمسح معاه
ALTER TABLE company_posting_accounts DROP CONSTRAINT company_posting_accounts_branch_id_fkey;
--> statement-breakpoint
ALTER TABLE company_posting_accounts ADD CONSTRAINT company_posting_accounts_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE;
