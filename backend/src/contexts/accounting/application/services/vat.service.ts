import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { and, asc, eq, gte, lte, sql } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { auditDetail } from "../../../../shared/audit/audit-context";
import { businessDateString } from "../../../../shared/time/business-date";
import { branches } from "../../../branches/infrastructure/persistence/branches.tables";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { POSTING_ROLE } from "../../domain/posting-role";
import { AccountingConflictError, AccountingInputError } from "../../domain/errors";
import { accounts, vatDocuments } from "../../infrastructure/persistence/accounting.tables";
import { ReverseJournalEntryHandler } from "../commands/reverse-journal-entry.handler";
import { AccountingPostingService } from "./accounting-posting.service";

const round2 = (n: number) => Math.round(n * 100) / 100;
export const DEFAULT_VAT_RATE = 14;

export type VatKind = "SALE" | "PURCHASE" | "PAYMENT";
const SOURCE: Record<VatKind, string> = { SALE: "vat_sale", PURCHASE: "vat_purchase", PAYMENT: "vat_payment" };
const KIND_LABEL: Record<VatKind, string> = { SALE: "فاتورة بيع ضريبية", PURCHASE: "فاتورة شراء ضريبية", PAYMENT: "سداد ضريبة" };

/** الضريبة من مبلغ شامل الضريبة: 1140 بنسبة 14% → صافي 1000 وضريبة 140 */
export function splitInclusive(gross: number, ratePercent: number): { net: number; vat: number } {
  const vat = round2((gross * ratePercent) / (100 + ratePercent));
  return { net: round2(gross - vat), vat };
}

export interface VatDocumentView {
  id: string;
  kind: VatKind;
  kindLabel: string;
  date: string;
  period: string;
  documentNumber: string | null;
  partyName: string | null;
  branchId: string | null;
  branchName: string | null;
  netAmount: number;
  vatAmount: number;
  rate: number | null;
  counterAccount: { id: string; code: string; name: string };
  journalEntryId: string;
  status: "ACTIVE" | "VOIDED";
  voidReason: string | null;
  notes: string | null;
}

export interface VatReturnReport {
  fromPeriod: string;
  toPeriod: string;
  /** المستحق من الفترات اللي قبل كده (موجب = لسه علينا، سالب = رصيد لينا مرحّل) */
  previousBalance: number;
  output: { net: number; vat: number; count: number };
  input: { net: number; vat: number; count: number };
  netForPeriod: number;
  payments: number;
  /** المستحق في آخر الفترة = السابق + (المخرجات - المدخلات) - السداد */
  closingBalance: number;
  /** رصيد حساب/حسابات الضريبة في الدفاتر في آخر الفترة - للمطابقة */
  ledgerBalance: number | null;
  documents: VatDocumentView[];
  blockers: string[];
}

function lastDayOf(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

// ضريبة القيمة المضافة لمطعم مسجّل بس مش كل أوردراته عليها ضريبة: بنسجّل الفواتير الضريبية بس.
// فاتورة البيع: المبيعات اتسجّلت بالإجمالي، فبنشيل الضريبة من الإيراد لحساب الضريبة (مدين إيراد / دائن ضريبة).
// فاتورة الشراء: مدين ضريبة المدخلات / دائن المورد (لو الضريبة فوق الفاتورة) أو الحساب اللي اتحمّل بيها.
// السداد: مدين الضريبة / دائن الخزنة أو البنك.
@Injectable()
export class VatService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ACCOUNT_REPOSITORY) private readonly accountRepo: AccountRepositoryPort,
    private readonly posting: AccountingPostingService,
    private readonly reverse: ReverseJournalEntryHandler,
    private readonly tx: TransactionService
  ) {}

  private async account(companyId: string, id: string, what: string) {
    const a = await this.accountRepo.findById(id);
    if (!a || a.companyId !== companyId) throw new AccountingInputError(`${what} مش من دليل الشركة دي`);
    if (!a.isPostable || !a.isActive) throw new AccountingInputError(`الحساب ${a.code} لازم يكون تفصيلي وفعّال`);
    return a;
  }

  private async vatAccounts(companyId: string) {
    const output = await this.posting.resolveAccount(POSTING_ROLE.VAT_PAYABLE, { companyId });
    const input = (await this.posting.resolveAccount(POSTING_ROLE.VAT_INPUT, { companyId })) ?? output;
    return { output, input };
  }

  async register(input: {
    companyId: string;
    kind: VatKind;
    date: Date;
    period?: string | null;
    branchId: string | null;
    documentNumber: string | null;
    partyName: string | null;
    supplierId: string | null;
    netAmount: number;
    vatAmount: number;
    rate: number | null;
    counterAccountId: string | null;
    notes: string | null;
    by: string | null;
  }): Promise<VatDocumentView> {
    const { companyId, kind } = input;
    const vat = round2(input.vatAmount);
    const net = kind === "PAYMENT" ? 0 : round2(input.netAmount);
    if (!(vat > 0)) throw new AccountingInputError("مبلغ الضريبة لازم يكون أكبر من صفر");
    if (net < 0) throw new AccountingInputError("الصافي مينفعش يكون سالب");
    const dateS = input.date.toISOString().slice(0, 10);
    if (dateS > businessDateString()) throw new AccountingInputError("التاريخ في المستقبل");
    const period = kind === "PAYMENT" ? input.period ?? dateS.slice(0, 7) : dateS.slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new AccountingInputError("الشهر لازم يكون بالشكل YYYY-MM");

    if (input.branchId) {
      const [b] = await this.db.select({ companyId: branches.company_id }).from(branches).where(eq(branches.id, input.branchId)).limit(1);
      if (!b || b.companyId !== companyId) throw new AccountingInputError("الفرع مش تبع الشركة دي");
    }

    const { output: outputAcc, input: inputAcc } = await this.vatAccounts(companyId);
    if (!outputAcc) throw new AccountingConflictError("حساب ضريبة القيمة المضافة مش متربط - اربطه من ربط الترحيل التلقائي");

    let partyName = input.partyName?.trim() || null;
    let supplierRef: string | null = null;
    let counterId = input.counterAccountId;
    if (kind === "PURCHASE" && input.supplierId) {
      const res = await this.db.execute<{ company_id: string; name: string }>(sql`select company_id, name from suppliers where id = ${input.supplierId}::uuid`);
      const sup = res.rows[0];
      if (!sup || sup.company_id !== companyId) throw new AccountingInputError("المورد مش تبع الشركة دي");
      partyName = partyName ?? sup.name;
      if (!counterId) {
        // الضريبة فوق الفاتورة ولسه هتتدفع للمورد → تتضاف على رصيده
        const ap = await this.posting.resolveAccount(POSTING_ROLE.SUPPLIER_PAYABLE, { companyId, branchId: input.branchId });
        if (!ap) throw new AccountingConflictError("حساب الموردين مش متربط");
        counterId = ap.id;
        supplierRef = input.supplierId;
      }
    }
    if (kind === "SALE" && !counterId) {
      const rev = await this.posting.resolveAccount(POSTING_ROLE.SALES_REVENUE, { companyId, branchId: input.branchId });
      if (!rev) throw new AccountingConflictError("حساب إيراد المبيعات مش متربط - اختار حساب الإيراد");
      counterId = rev.id;
    }
    if (!counterId) throw new AccountingInputError(kind === "PAYMENT" ? "اختار الخزنة أو البنك اللي اتدفع منه" : "اختار الحساب المقابل");
    const counter = await this.account(companyId, counterId, "الحساب المقابل");
    if (counter.id === outputAcc.id || counter.id === inputAcc?.id) throw new AccountingInputError("الحساب المقابل هو حساب الضريبة نفسه");
    if (kind === "SALE" && counter.accountType !== "REVENUE") throw new AccountingInputError("فاتورة البيع لازم الضريبة تتشال من حساب إيراد");
    if (kind === "PAYMENT" && counter.accountType !== "ASSET") throw new AccountingInputError("السداد لازم يكون من خزنة أو بنك أو محفظة");

    const id = randomUUID();
    const docNo = input.documentNumber?.trim() || null;
    const desc = `${KIND_LABEL[kind]}${docNo ? ` رقم ${docNo}` : ""}${partyName ? ` - ${partyName}` : ""}${kind === "PAYMENT" ? ` عن ${period}` : ""}`;
    const lines =
      kind === "SALE"
        ? [
            { accountId: counter.id, debit: vat, credit: 0 },
            { accountId: outputAcc.id, debit: 0, credit: vat },
          ]
        : kind === "PURCHASE"
          ? [
              { accountId: (inputAcc ?? outputAcc).id, debit: vat, credit: 0 },
              { accountId: counter.id, debit: 0, credit: vat, ...(supplierRef ? { referenceType: "supplier", referenceId: supplierRef } : {}) },
            ]
          : [
              { accountId: outputAcc.id, debit: vat, credit: 0 },
              { accountId: counter.id, debit: 0, credit: vat },
            ];

    return this.tx.run(async () => {
      const entry = JournalEntry.register({
        companyId,
        entryDate: input.date,
        sourceType: SOURCE[kind],
        sourceId: id,
        branchId: input.branchId,
        description: desc,
        lines,
        createdBy: input.by,
      });
      await this.posting.postOnce(entry);
      await this.db.insert(vatDocuments).values({
        id,
        company_id: companyId,
        branch_id: input.branchId,
        kind,
        doc_date: input.date,
        period,
        document_number: docNo,
        party_name: partyName,
        supplier_id: kind === "PURCHASE" ? input.supplierId : null,
        net_amount: net,
        vat_amount: vat,
        rate: kind === "PAYMENT" ? null : input.rate,
        counter_account_id: counter.id,
        journal_entry_id: entry.id,
        notes: input.notes?.trim() || null,
        created_by: input.by,
      });
      auditDetail({ entityType: "vat_documents", entityId: id, after: { kind, period, net, vat } });
      return (await this.listDocs(companyId, { id }))[0];
    });
  }

  async void(companyId: string, id: string, reason: string, by: string | null): Promise<void> {
    if (!reason.trim()) throw new AccountingInputError("لازم تكتب سبب الإلغاء");
    await this.tx.run(async () => {
      if (!(await this.tx.lockRow("vat_documents", id))) throw new AccountingInputError("المستند مش موجود");
      const [doc] = await this.db.select().from(vatDocuments).where(and(eq(vatDocuments.id, id), eq(vatDocuments.company_id, companyId))).limit(1);
      if (!doc) throw new AccountingInputError("المستند مش موجود");
      if (doc.status === "VOIDED") throw new AccountingConflictError("المستند ملغي بالفعل");
      await this.reverse.execute({ entryId: doc.journal_entry_id, reversedBy: by, reason: `إلغاء ${KIND_LABEL[doc.kind as VatKind]}: ${reason.trim()}`, allowProtectedSource: true });
      await this.db.update(vatDocuments).set({ status: "VOIDED", voided_by: by, voided_at: new Date(), void_reason: reason.trim() }).where(eq(vatDocuments.id, id));
      auditDetail({ entityType: "vat_documents", entityId: id, before: { status: "ACTIVE" }, after: { status: "VOIDED", reason } });
    });
  }

  private async listDocs(companyId: string, f: { id?: string; from?: string; to?: string }): Promise<VatDocumentView[]> {
    const where = [eq(vatDocuments.company_id, companyId)];
    if (f.id) where.push(eq(vatDocuments.id, f.id));
    if (f.from) where.push(gte(vatDocuments.period, f.from));
    if (f.to) where.push(lte(vatDocuments.period, f.to));
    const rows = await this.db
      .select({ d: vatDocuments, code: accounts.code, accName: accounts.name, branchName: branches.name })
      .from(vatDocuments)
      .innerJoin(accounts, eq(accounts.id, vatDocuments.counter_account_id))
      .leftJoin(branches, eq(branches.id, vatDocuments.branch_id))
      .where(and(...where))
      .orderBy(asc(vatDocuments.period), asc(vatDocuments.doc_date), asc(vatDocuments.created_at));
    return rows.map(({ d, code, accName, branchName }) => ({
      id: d.id,
      kind: d.kind as VatKind,
      kindLabel: KIND_LABEL[d.kind as VatKind],
      date: d.doc_date.toISOString().slice(0, 10),
      period: d.period,
      documentNumber: d.document_number,
      partyName: d.party_name,
      branchId: d.branch_id,
      branchName,
      netAmount: round2(Number(d.net_amount)),
      vatAmount: round2(Number(d.vat_amount)),
      rate: d.rate == null ? null : Number(d.rate),
      counterAccount: { id: d.counter_account_id, code, name: accName },
      journalEntryId: d.journal_entry_id,
      status: d.status as "ACTIVE" | "VOIDED",
      voidReason: d.void_reason,
      notes: d.notes,
    }));
  }

  async report(companyId: string, fromPeriod: string, toPeriod: string): Promise<VatReturnReport> {
    if (fromPeriod > toPeriod) throw new AccountingInputError("شهر البداية بعد شهر النهاية");
    const blockers: string[] = [];
    const { output: outputAcc, input: inputAcc } = await this.vatAccounts(companyId);
    if (!outputAcc) blockers.push("حساب ضريبة القيمة المضافة مش متربط - اربطه من ربط الترحيل التلقائي");

    const [prev] = await this.db
      .select({
        v: sql<string>`coalesce(sum(case ${vatDocuments.kind} when 'SALE' then ${vatDocuments.vat_amount} else -${vatDocuments.vat_amount} end), 0)`,
      })
      .from(vatDocuments)
      .where(and(eq(vatDocuments.company_id, companyId), eq(vatDocuments.status, "ACTIVE"), sql`${vatDocuments.period} < ${fromPeriod}`));
    const documents = await this.listDocs(companyId, { from: fromPeriod, to: toPeriod });
    const active = documents.filter((d) => d.status === "ACTIVE");
    const agg = (k: VatKind) => {
      const ds = active.filter((d) => d.kind === k);
      return { net: round2(ds.reduce((s, d) => s + d.netAmount, 0)), vat: round2(ds.reduce((s, d) => s + d.vatAmount, 0)), count: ds.length };
    };
    const output = agg("SALE");
    const inp = agg("PURCHASE");
    const payments = agg("PAYMENT").vat;
    const previousBalance = round2(Number(prev?.v ?? 0));
    const netForPeriod = round2(output.vat - inp.vat);

    let ledgerBalance: number | null = null;
    if (outputAcc) {
      const ids = [...new Set([outputAcc.id, inputAcc?.id].filter(Boolean) as string[])];
      const res = await this.db.execute<{ bal: string }>(sql`
        select coalesce(sum(l.credit - l.debit), 0) as bal
          from journal_entry_lines l join journal_entries je on je.id = l.journal_entry_id
         where je.company_id = ${companyId}::uuid and je.status in ('POSTED', 'REVERSED')
           and je.entry_date <= ${lastDayOf(toPeriod)}::date
           and l.account_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
      ledgerBalance = round2(Number(res.rows[0]?.bal ?? 0));
    }

    return {
      fromPeriod,
      toPeriod,
      previousBalance,
      output,
      input: inp,
      netForPeriod,
      payments,
      closingBalance: round2(previousBalance + netForPeriod - payments),
      ledgerBalance,
      documents,
      blockers,
    };
  }
}
