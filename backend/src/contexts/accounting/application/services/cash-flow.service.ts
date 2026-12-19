import { Inject, Injectable } from "@nestjs/common";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { POSTING_ROLE } from "../../domain/posting-role";
import { accounts, companyPostingAccounts } from "../../infrastructure/persistence/accounting.tables";

const round2 = (n: number) => Math.round(n * 100) / 100;
const dateStr = (d: Date) => d.toISOString().slice(0, 10);

export type CashFlowSectionKey = "operating" | "investing" | "financing";

export interface CashFlowLine {
  accountId: string;
  code: string;
  name: string;
  inflow: number;
  outflow: number;
  net: number;
}

export interface CashFlowSection {
  key: CashFlowSectionKey;
  label: string;
  lines: CashFlowLine[];
  inflow: number;
  outflow: number;
  net: number;
}

export interface CashFlowStatement {
  from: string;
  to: string;
  cashAccounts: { id: string; code: string; name: string; opening: number; closing: number }[];
  opening: number;
  closing: number;
  netChange: number;
  sections: CashFlowSection[];
  /** حركة نقدية في قيود مالهاش طرف تاني واضح */
  unclassified: number;
  /** فرق تقريب التوزيع (قروش) */
  roundingDifference: number;
}

const SECTION_LABEL: Record<CashFlowSectionKey, string> = {
  operating: "الأنشطة التشغيلية",
  investing: "الأنشطة الاستثمارية",
  financing: "الأنشطة التمويلية",
};

// الحسابات اللي بتتحسب نقدية: الخزائن والبنوك والمحافظ وتحصيلات البطاقات (1.1.1 / 1.1.2 / 1.1.3)
// + أي حساب متربط بدور نقدي في ربط الترحيل (عشان الدلائل القديمة زي 1100).
// قيود شراء وبيع الأصول كلها استثمارية (حتى ربح/خسارة البيع)
const INVESTING_SOURCES = "'fixed_asset_acquisition', 'fixed_asset_disposal'";

const CASH_ROLES = [POSTING_ROLE.CASH, POSTING_ROLE.INSTAPAY, POSTING_ROLE.ORANGE_CASH, POSTING_ROLE.CARD_IN_TRANSIT];

export function cashFlowSection(account: { code: string; accountType: string }): CashFlowSectionKey {
  if (account.accountType === "EQUITY") return "financing";
  if (account.accountType === "LIABILITY" && account.code.startsWith("2.2")) return "financing";
  if (account.accountType === "ASSET" && account.code.startsWith("1.") && !account.code.startsWith("1.1")) return "investing";
  return "operating";
}

// قائمة التدفقات النقدية بالطريقة المباشرة من القيود: كل قيد فيه حركة نقدية بيتوزع صافيها على الحسابات المقابلة
// (الطرف الدائن لو النقدية زادت، والمدين لو قلّت) بنسبة مبالغها، وكل حساب مقابل بيتصنف تشغيلي/استثماري/تمويلي.
// التحويل بين خزنة وبنك صافيه صفر فمش بيظهر. الافتتاحي + صافي التدفقات = الختامي بالظبط (إلا قروش التقريب).
@Injectable()
export class CashFlowService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async report(companyId: string, from: Date, to: Date): Promise<CashFlowStatement> {
    const cashAccounts = await this.cashAccounts(companyId);
    const empty: CashFlowStatement = {
      from: dateStr(from),
      to: dateStr(to),
      cashAccounts: [],
      opening: 0,
      closing: 0,
      netChange: 0,
      sections: (Object.keys(SECTION_LABEL) as CashFlowSectionKey[]).map((key) => ({ key, label: SECTION_LABEL[key], lines: [], inflow: 0, outflow: 0, net: 0 })),
      unclassified: 0,
      roundingDifference: 0,
    };
    if (cashAccounts.length === 0) return empty;
    const ids = sql.join(
      cashAccounts.map((a) => sql`${a.id}::uuid`),
      sql`, `
    );
    const fromS = dateStr(from);
    const toS = dateStr(to);

    const balances = await this.db.execute<{ account_id: string; opening: string; closing: string }>(sql`
      select l.account_id,
             coalesce(sum(case when je.entry_date < ${fromS}::date then l.debit - l.credit else 0 end), 0) as opening,
             coalesce(sum(l.debit - l.credit), 0) as closing
        from journal_entry_lines l
        join journal_entries je on je.id = l.journal_entry_id
       where je.company_id = ${companyId}::uuid and je.status in ('POSTED', 'REVERSED')
         and je.entry_date <= ${toS}::date and l.account_id in (${ids})
       group by l.account_id`);
    const balanceById = new Map(balances.rows.map((r) => [r.account_id, { opening: round2(Number(r.opening)), closing: round2(Number(r.closing)) }]));

    const flows = await this.db.execute<{ account_id: string | null; investing: boolean; inflow: string; outflow: string }>(sql`
      with ent as (
        select je.id, je.source_type from journal_entries je
         where je.company_id = ${companyId}::uuid and je.status in ('POSTED', 'REVERSED')
           and je.entry_date between ${fromS}::date and ${toS}::date
      ),
      cash as (
        select l.journal_entry_id as eid, sum(l.debit - l.credit) as c
          from journal_entry_lines l join ent on ent.id = l.journal_entry_id
         where l.account_id in (${ids})
         group by l.journal_entry_id
        having sum(l.debit - l.credit) <> 0
      ),
      nc as (
        select l.journal_entry_id as eid, l.account_id,
               sum(case when cash.c > 0 then l.credit - l.debit else l.debit - l.credit end) as w
          from journal_entry_lines l join cash on cash.eid = l.journal_entry_id
         where l.account_id not in (${ids})
         group by l.journal_entry_id, l.account_id
      ),
      alloc as (
        select nc.account_id, ent.source_type in (${sql.raw(INVESTING_SOURCES)}) as investing,
               cash.c * nc.w / sum(nc.w) over (partition by nc.eid) as amt
          from nc join cash on cash.eid = nc.eid join ent on ent.id = nc.eid
         where nc.w > 0
        union all
        select null::uuid, false, cash.c from cash where not exists (select 1 from nc where nc.eid = cash.eid and nc.w > 0)
      )
      select account_id, investing,
             coalesce(sum(case when amt > 0 then amt else 0 end), 0) as inflow,
             coalesce(sum(case when amt < 0 then -amt else 0 end), 0) as outflow
        from alloc group by account_id, investing`);

    const counterIds = flows.rows.map((r) => r.account_id).filter((x): x is string => !!x);
    const meta = counterIds.length
      ? await this.db
          .select({ id: accounts.id, code: accounts.code, name: accounts.name, accountType: accounts.account_type })
          .from(accounts)
          .where(inArray(accounts.id, counterIds))
      : [];
    const metaById = new Map(meta.map((m) => [m.id, m]));

    const sections = empty.sections.map((s) => ({ ...s, lines: [] as CashFlowLine[] }));
    let unclassified = 0;
    for (const r of flows.rows) {
      const inflow = round2(Number(r.inflow));
      const outflow = round2(Number(r.outflow));
      const m = r.account_id ? metaById.get(r.account_id) : undefined;
      if (!m) {
        unclassified = round2(unclassified + inflow - outflow);
        continue;
      }
      const section = sections.find((s) => s.key === (r.investing ? "investing" : cashFlowSection(m)))!;
      const existing = section.lines.find((l) => l.accountId === m.id);
      if (existing) {
        existing.inflow = round2(existing.inflow + inflow);
        existing.outflow = round2(existing.outflow + outflow);
        existing.net = round2(existing.inflow - existing.outflow);
      } else section.lines.push({ accountId: m.id, code: m.code, name: m.name, inflow, outflow, net: round2(inflow - outflow) });
    }
    for (const s of sections) {
      s.lines.sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
      s.inflow = round2(s.lines.reduce((t, l) => t + l.inflow, 0));
      s.outflow = round2(s.lines.reduce((t, l) => t + l.outflow, 0));
      s.net = round2(s.inflow - s.outflow);
    }

    const cash = cashAccounts
      .map((a) => ({ ...a, ...(balanceById.get(a.id) ?? { opening: 0, closing: 0 }) }))
      .sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
    const opening = round2(cash.reduce((t, a) => t + a.opening, 0));
    const closing = round2(cash.reduce((t, a) => t + a.closing, 0));
    const netChange = round2(closing - opening);
    const explained = round2(sections.reduce((t, s) => t + s.net, 0) + unclassified);
    return {
      from: fromS,
      to: toS,
      cashAccounts: cash.filter((a) => a.opening !== 0 || a.closing !== 0),
      opening,
      closing,
      netChange,
      sections,
      unclassified,
      roundingDifference: round2(netChange - explained),
    };
  }

  private async cashAccounts(companyId: string): Promise<{ id: string; code: string; name: string }[]> {
    const mapped = this.db
      .select({ id: companyPostingAccounts.account_id })
      .from(companyPostingAccounts)
      .where(and(eq(companyPostingAccounts.company_id, companyId), inArray(companyPostingAccounts.role, CASH_ROLES)));
    return this.db
      .select({ id: accounts.id, code: accounts.code, name: accounts.name })
      .from(accounts)
      .where(
        and(
          eq(accounts.company_id, companyId),
          eq(accounts.account_type, "ASSET"),
          eq(accounts.is_postable, true),
          or(sql`${accounts.code} ~ '^1\\.1\\.[123](\\.|$)'`, inArray(accounts.id, mapped))
        )
      );
  }
}
