import "dotenv/config";
import { createScriptDb, closeScriptDb } from "../../src/shared/database/script-db";
import { assertLocalDevDatabase } from "./seed-dev";
import { AccountRepository } from "../../src/contexts/accounting/infrastructure/persistence/account.repository";
import { RegisterAccountHandler } from "../../src/contexts/accounting/application/commands/register-account.handler";
import { SATAMONI_COMPANY_ID } from "../../src/contexts/companies/domain/company";
import { CHART_OF_ACCOUNTS } from "./demo/demo-data";
import { and, eq, isNull } from "drizzle-orm";
import { companyPostingAccounts } from "../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { POSTING_ROLE } from "../../src/contexts/accounting/domain/posting-role";

// حساب الفيزا مالوش كود افتراضي في الدليل، فبنضيفه ونربطه بدور CARD_IN_TRANSIT
const CARD_ACCOUNT = { code: "1325", name: "بطاقات الدفع تحت التحصيل", type: "ASSET" as const, parent: "1300" };

// دليل حسابات افتراضي لقاعدة التجربة المحلية: بيضيف الحسابات الناقصة بس (حسب الكود)، وميلمسش الموجود.
async function main() {
  const url = process.env.DATABASE_URL;
  assertLocalDevDatabase(url);
  const db = createScriptDb(url!);
  try {
    const repo = new AccountRepository(db);
    const register = new RegisterAccountHandler(repo);
    const parents = new Set(CHART_OF_ACCOUNTS.map((a) => a.parent).filter(Boolean));
    let created = 0;
    for (const spec of CHART_OF_ACCOUNTS) {
      if (await repo.existsByCode(SATAMONI_COMPANY_ID, spec.code)) continue;
      const parent = spec.parent ? await repo.findByCode(SATAMONI_COMPANY_ID, spec.parent) : null;
      await register.execute({
        code: spec.code,
        name: spec.name,
        accountType: spec.type,
        companyId: SATAMONI_COMPANY_ID,
        parentAccountId: parent?.id ?? null,
        isSystemAccount: spec.system ?? false,
        isPostable: !parents.has(spec.code),
      });
      created++;
    }
    if (!(await repo.existsByCode(SATAMONI_COMPANY_ID, CARD_ACCOUNT.code))) {
      const parent = await repo.findByCode(SATAMONI_COMPANY_ID, CARD_ACCOUNT.parent);
      await register.execute({ code: CARD_ACCOUNT.code, name: CARD_ACCOUNT.name, accountType: CARD_ACCOUNT.type, companyId: SATAMONI_COMPANY_ID, parentAccountId: parent?.id ?? null, isPostable: true });
      created++;
    }
    const [mapped] = await db
      .select({ id: companyPostingAccounts.id })
      .from(companyPostingAccounts)
      .where(and(eq(companyPostingAccounts.company_id, SATAMONI_COMPANY_ID), eq(companyPostingAccounts.role, POSTING_ROLE.CARD_IN_TRANSIT), isNull(companyPostingAccounts.branch_id)));
    if (!mapped) {
      const card = await repo.findByCode(SATAMONI_COMPANY_ID, CARD_ACCOUNT.code);
      if (card) await db.insert(companyPostingAccounts).values({ company_id: SATAMONI_COMPANY_ID, role: POSTING_ROLE.CARD_IN_TRANSIT, account_id: card.id });
    }
    console.log(`OK: ${created} accounts added - chart of accounts ready.`);
  } finally {
    await closeScriptDb(db);
  }
}

main().catch((err) => {
  console.error("FAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
