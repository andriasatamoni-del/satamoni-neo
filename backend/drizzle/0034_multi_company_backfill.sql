UPDATE branches
SET company_id = '00000000-0000-4000-8000-00000000c002'
WHERE is_central_kitchen
   OR name ILIKE '%مخزن%'
   OR name ILIKE '%المطبخ المركزي%'
   OR name ILIKE '%warehouse%'
   OR name ILIKE '%central kitchen%';
--> statement-breakpoint
UPDATE employees e
SET company_id = b.company_id
FROM branches b
WHERE e.restricted_branch_id = b.id AND e.company_id <> b.company_id;
--> statement-breakpoint
CREATE FUNCTION public.enforce_journal_entry_company() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      branch_company UUID;
    BEGIN
      IF NEW.branch_id IS NOT NULL THEN
        SELECT company_id INTO branch_company FROM branches WHERE id = NEW.branch_id;
        IF branch_company IS DISTINCT FROM NEW.company_id THEN
          RAISE EXCEPTION 'القيد تابع لشركة غير شركة الفرع بتاعه' USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      RETURN NEW;
    END;
    $$;
--> statement-breakpoint
CREATE TRIGGER trg_journal_entry_company
    BEFORE INSERT OR UPDATE OF company_id, branch_id ON public.journal_entries
    FOR EACH ROW EXECUTE FUNCTION public.enforce_journal_entry_company();
--> statement-breakpoint
CREATE FUNCTION public.enforce_journal_line_account() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      entry_company UUID;
      account_company UUID;
      account_postable BOOLEAN;
    BEGIN
      SELECT company_id INTO entry_company FROM journal_entries WHERE id = NEW.journal_entry_id;
      SELECT company_id, is_postable INTO account_company, account_postable FROM accounts WHERE id = NEW.account_id;
      IF account_company IS DISTINCT FROM entry_company THEN
        RAISE EXCEPTION 'الحساب ده تابع لشركة تانية غير شركة القيد' USING ERRCODE = 'check_violation';
      END IF;
      IF NOT account_postable THEN
        RAISE EXCEPTION 'الحساب ده تجميعي ومينفعش يترحّل عليه' USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END;
    $$;
--> statement-breakpoint
CREATE TRIGGER trg_journal_line_account
    BEFORE INSERT OR UPDATE OF account_id, journal_entry_id ON public.journal_entry_lines
    FOR EACH ROW EXECUTE FUNCTION public.enforce_journal_line_account();
--> statement-breakpoint
CREATE FUNCTION public.enforce_company_posting_account() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      account_company UUID;
      account_postable BOOLEAN;
      branch_company UUID;
    BEGIN
      SELECT company_id, is_postable INTO account_company, account_postable FROM accounts WHERE id = NEW.account_id;
      IF account_company IS DISTINCT FROM NEW.company_id THEN
        RAISE EXCEPTION 'حساب الترحيل لازم يكون من دليل حسابات نفس الشركة' USING ERRCODE = 'check_violation';
      END IF;
      IF NOT account_postable THEN
        RAISE EXCEPTION 'حساب الترحيل لازم يكون حساب تفصيلي مش تجميعي' USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.branch_id IS NOT NULL THEN
        SELECT company_id INTO branch_company FROM branches WHERE id = NEW.branch_id;
        IF branch_company IS DISTINCT FROM NEW.company_id THEN
          RAISE EXCEPTION 'الفرع ده تابع لشركة تانية' USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      RETURN NEW;
    END;
    $$;
--> statement-breakpoint
CREATE TRIGGER trg_company_posting_account
    BEFORE INSERT OR UPDATE ON public.company_posting_accounts
    FOR EACH ROW EXECUTE FUNCTION public.enforce_company_posting_account();
--> statement-breakpoint
CREATE FUNCTION public.enforce_treasury_company() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      account_company UUID;
      branch_company UUID;
    BEGIN
      SELECT company_id INTO account_company FROM accounts WHERE id = NEW.account_id;
      IF account_company IS DISTINCT FROM NEW.company_id THEN
        RAISE EXCEPTION 'حساب الخزنة لازم يكون من دليل حسابات نفس الشركة' USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.branch_id IS NOT NULL THEN
        SELECT company_id INTO branch_company FROM branches WHERE id = NEW.branch_id;
        IF branch_company IS DISTINCT FROM NEW.company_id THEN
          RAISE EXCEPTION 'الفرع ده تابع لشركة تانية' USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      RETURN NEW;
    END;
    $$;
--> statement-breakpoint
CREATE TRIGGER trg_treasury_company
    BEFORE INSERT OR UPDATE OF company_id, account_id, branch_id ON public.treasuries
    FOR EACH ROW EXECUTE FUNCTION public.enforce_treasury_company();
--> statement-breakpoint
CREATE FUNCTION public.prevent_branch_company_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF NEW.company_id IS DISTINCT FROM OLD.company_id
         AND EXISTS (SELECT 1 FROM journal_entries WHERE branch_id = NEW.id) THEN
        RAISE EXCEPTION 'مينفعش تنقل فرع عليه قيود لشركة تانية' USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END;
    $$;
--> statement-breakpoint
CREATE TRIGGER trg_branch_company_change
    BEFORE UPDATE OF company_id ON public.branches
    FOR EACH ROW EXECUTE FUNCTION public.prevent_branch_company_change();
--> statement-breakpoint
INSERT INTO permissions (key, group_key, group_label, label, sort_order)
VALUES ('companies.manage', 'companies', 'الشركات', 'تعديل بيانات الشركات وربط حسابات الترحيل', 130)
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role, permission_key)
SELECT key, 'companies.manage' FROM roles WHERE key = 'admin'
ON CONFLICT DO NOTHING;
