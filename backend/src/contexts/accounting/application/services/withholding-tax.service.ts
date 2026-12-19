import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { and, asc, eq, sql } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { auditDetail } from "../../../../shared/audit/audit-context";
import { businessDateString } from "../../../../shared/time/business-date";
import { branches } from "../../../branches/infrastructure/persistence/branches.tables";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import { ACCOUNT_REPOSITORY, type AccountRepositoryPort } from "../../domain/ports/account-repository.port";
import { POSTING_ROLE } from "../../domain/posting-role";
import { AccountingConflictError, AccountingInputError } from "../../domain/errors";
import { accounts, withholdingTaxDocuments } from "../../infrastructure/persistence/accounting.tables";
import { ReverseJournalEntryHandler } from "../commands/reverse-journal-entry.handler";
import { AccountingPostingService } from "./accounting-posting.service";

const round2 = (n: number) => Math.round(n * 100) / 100;

export type WhtKind = "WITHHELD_FROM_SUPPLIER" | "WITHHELD_BY_CUSTOMER" | "PAYMENT";
export const WHT_SOURCE: Record<WhtKind, string> = {
  WITHHELD_FROM_SUPPLIER: "withholding_supplier",
  WITHHELD_BY_CUSTOMER: "withholding_customer",
  PAYMENT: "withholding_payment",
};
export const WHT_KIND_LABEL: Record<WhtKind, string> = {
  WITHHELD_FROM_SUPPLIER: "خصم من مورد",
  WITHHELD_BY_CUSTOMER: "خصم من عميل لينا",
  PAYMENT: "توريد للمصلحة",
};
const QUARTER = /^\d{4}-Q[1-4]$/;

export function quarterOf(date: string): string {
  const [y, m] = date.split("-").map(Number);
  return `${y}-Q${Math.ceil(m / 3)}`;
}

export function quarterEnd(q: string): string {
  const [y, n] = [Number(q.slice(0, 4)), Number(q.slice(6))];
  return new Date(Date.UTC(y, n * 3, 0)).toISOString().slice(0, 10);
}

export interface WhtDocumentView {
  id: string;
  kind: WhtKind;
  kindLabel: string;
  date: string;
  quarter: string;
  documentNumber: string | null;
  partyName: string | null;
  taxRegistrationNumber: string | null;
  supplierId: string | null;
  creditCustomerId: string | null;
  fromCustomerReceipt: boolean;
  branchName: string | null;
  baseAmount: number;
  rate: number | null;
  taxAmount: number;
  counterAccount: { id: string; code: string; name: string };
  journalEntryId: string;
  status: "ACTIVE" | "VOIDED";
  voidReason: string | null;
  notes: string | null;
}

export interface WhtQuarterReport {
  quarter: string;
  /** المستحق للمصلحة من الأرباع اللي قبل كده */
  previousPayable: number;
  withheldFromSuppliers: number;
  payments: number;
  closingPayable: number;
  withheldByCustomers: number;
  /** نموذج 41: إجمالي لكل مورد (اسم + رقم تسجيل) */
  byParty: { partyName: string; taxRegistrationNumber: string | null; baseAmount: number; taxAmount: number; count: number }[];
  ledgerPayable: number | null;
  ledgerReceivable: number | null;
  documents: WhtDocumentView[];
  blockers: string[];
}

// ضرايب الخصم والتحصيل تحت حساب:
// خصم من مورد: مدين المورد (أو الحساب المقابل) / دائن ضرايب خصم مستحقة.
// عميل خصم مننا: مدين ضرايب مخصومة لنا / دائن الحساب المقابل (العميل أو الإيراد).
// التوريد: مدين ضرايب خصم مستحقة / دائن الخزنة أو البنك.
@Injectable()
export class WithholdingTaxService {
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

  async whtAccounts(companyId: string) {
    const payable = await this.posting.resolveAccount(POSTING_ROLE.WHT_PAYABLE, { companyId });
    const receivable = await this.posting.resolveAccount(POSTING_ROLE.WHT_RECEIVABLE, { companyId });
    return { payable, receivable };
  }

  async register(input: {
    companyId: string;
    kind: WhtKind;
    date: Date;
    quarter?: string | null;
    branchId: string | null;
    documentNumber: string | null;
    partyName: string | null;
    taxRegistrationNumber: string | null;
    supplierId: string | null;
    baseAmount: number;
    rate: number | null;
    taxAmount: number;
    counterAccountId: string | null;
    notes: string | null;
    by: string | null;
  }): Promise<WhtDocumentView> {
    const { companyId, kind } = input;
    const tax = round2(input.taxAmount);
    const base = kind === "PAYMENT" ? 0 : round2(input.baseAmount);
    if (!(tax > 0)) throw new AccountingInputError("مبلغ الضريبة لازم يكون أكبر من صفر");
    if (base < 0) throw new AccountingInputError("المبلغ الأساسي مينفعش يكون سالب");
    if (kind !== "PAYMENT" && base > 0 && tax > base) throw new AccountingInputError("الضريبة أكبر من المبلغ الأساسي");
    const dateS = input.date.toISOString().slice(0, 10);
    if (dateS > businessDateString()) throw new AccountingInputError("التاريخ في المستقبل");
    const quarter = kind === "PAYMENT" && input.quarter ? input.quarter : quarterOf(dateS);
    if (!QUARTER.test(quarter)) throw new AccountingInputError("الربع لازم يكون بالشكل YYYY-Q1");

    if (input.branchId) {
      const [b] = await this.db.select({ companyId: branches.company_id }).from(branches).where(eq(branches.id, input.branchId)).limit(1);
      if (!b || b.companyId !== companyId) throw new AccountingInputError("الفرع مش تبع الشركة دي");
    }
    const { payable, receivable } = await this.whtAccounts(companyId);
    const taxAcc = kind === "WITHHELD_BY_CUSTOMER" ? receivable : payable;
    if (!taxAcc)
      throw new AccountingConflictError(
        kind === "WITHHELD_BY_CUSTOMER"
          ? "حساب «ضرائب مخصومة لنا من العملاء» مش متربط - اربطه من ربط الترحيل التلقائي"
          : "حساب «ضرائب الخصم والتحصيل تحت حساب» مش متربط - اربطه من ربط الترحيل التلقائي"
      );

    let partyName = input.partyName?.trim() || null;
    let supplierRef: string | null = null;
    let counterId = input.counterAccountId;
    if (kind === "WITHHELD_FROM_SUPPLIER" && input.supplierId) {
      const res = await this.db.execute<{ company_id: string; name: string }>(sql`select company_id, name from suppliers where id = ${input.supplierId}::uuid`);
      const sup = res.rows[0];
      if (!sup || sup.company_id !== companyId) throw new AccountingInputError("المورد مش تبع الشركة دي");
      partyName = partyName ?? sup.name;
      if (!counterId) {
        // الضريبة اتخصمت من المستحق للمورد → رصيده يقل بيها
        const ap = await this.posting.resolveAccount(POSTING_ROLE.SUPPLIER_PAYABLE, { companyId, branchId: input.branchId });
        if (!ap) throw new AccountingConflictError("حساب الموردين مش متربط");
        counterId = ap.id;
        supplierRef = input.supplierId;
      }
    }
    if (kind !== "PAYMENT" && !partyName) throw new AccountingInputError("اكتب اسم الطرف التاني (المورد أو العميل)");
    if (!counterId) throw new AccountingInputError(kind === "PAYMENT" ? "اختار الخزنة أو البنك اللي اتدفع منه" : "اختار الحساب المقابل");
    const counter = await this.account(companyId, counterId, "الحساب المقابل");
    if (counter.id === payable?.id || counter.id === receivable?.id) throw new AccountingInputError("الحساب المقابل هو حساب الضريبة نفسه");
    if (kind === "PAYMENT" && counter.accountType !== "ASSET") throw new AccountingInputError("التوريد لازم يكون من خزنة أو بنك أو محفظة");

    const id = randomUUID();
    const docNo = input.documentNumber?.trim() || null;
    const desc = `${WHT_KIND_LABEL[kind]}${docNo ? ` رقم ${docNo}` : ""}${partyName ? ` - ${partyName}` : ""}${kind === "PAYMENT" ? ` عن ${quarter}` : ""}`;
    const lines =
      kind === "WITHHELD_FROM_SUPPLIER"
        ? [
            { accountId: counter.id, debit: tax, credit: 0, ...(supplierRef ? { referenceType: "supplier", referenceId: supplierRef } : {}) },
            { accountId: taxAcc.id, debit: 0, credit: tax },
          ]
        : kind === "WITHHELD_BY_CUSTOMER"
          ? [
              { accountId: taxAcc.id, debit: tax, credit: 0 },
              { accountId: counter.id, debit: 0, credit: tax },
            ]
          : [
              { accountId: taxAcc.id, debit: tax, credit: 0 },
              { accountId: counter.id, debit: 0, credit: tax },
            ];

    return this.tx.run(async () => {
      const entry = JournalEntry.register({
        companyId,
        entryDate: input.date,
        sourceType: WHT_SOURCE[kind],
        sourceId: id,
        branchId: input.branchId,
        description: desc,
        lines,
        createdBy: input.by,
      });
      await this.posting.postOnce(entry);
      await this.db.insert(withholdingTaxDocuments).values({
        id,
        company_id: companyId,
        kind,
        doc_date: input.date,
        quarter,
        document_number: docNo,
        party_name: partyName,
        tax_registration_number: input.taxRegistrationNumber?.trim() || null,
        supplier_id: kind === "WITHHELD_FROM_SUPPLIER" ? input.supplierId : null,
        branch_id: input.branchId,
        base_amount: base,
        rate: kind === "PAYMENT" ? null : input.rate,
        tax_amount: tax,
        counter_account_id: counter.id,
        journal_entry_id: entry.id,
        notes: input.notes?.trim() || null,
        created_by: input.by,
      });
      auditDetail({ entityType: "withholding_tax_documents", entityId: id, after: { kind, quarter, base, tax } });
      return (await this.listDocs(companyId, { id }))[0];
    });
  }

  async void(companyId: string, id: string, reason: string, by: string | null): Promise<void> {
    if (!reason.trim()) throw new AccountingInputError("لازم تكتب سبب الإلغاء");
    await this.tx.run(async () => {
      if (!(await this.tx.lockRow("withholding_tax_documents", id))) throw new AccountingInputError("المستند مش موجود");
      const [doc] = await this.db
        .select()
        .from(withholdingTaxDocuments)
        .where(and(eq(withholdingTaxDocuments.id, id), eq(withholdingTaxDocuments.company_id, companyId)))
        .limit(1);
      if (!doc) throw new AccountingInputError("المستند مش موجود");
      if (doc.status === "VOIDED") throw new AccountingConflictError("المستند ملغي بالفعل");
      if (doc.credit_customer_document_id) throw new AccountingConflictError("الخصم ده جزء من تحصيل عميل آجل - ألغي التحصيل نفسه من شاشة عملاء الآجل");
      await this.reverse.execute({
        entryId: doc.journal_entry_id,
        reversedBy: by,
        reason: `إلغاء ${WHT_KIND_LABEL[doc.kind as WhtKind]}: ${reason.trim()}`,
        allowProtectedSource: true,
      });
      await this.db
        .update(withholdingTaxDocuments)
        .set({ status: "VOIDED", voided_by: by, voided_at: new Date(), void_reason: reason.trim() })
        .where(eq(withholdingTaxDocuments.id, id));
      auditDetail({ entityType: "withholding_tax_documents", entityId: id, before: { status: "ACTIVE" }, after: { status: "VOIDED", reason } });
    });
  }

  async listDocs(companyId: string, f: { id?: string; quarter?: string }): Promise<WhtDocumentView[]> {
    const where = [eq(withholdingTaxDocuments.company_id, companyId)];
    if (f.id) where.push(eq(withholdingTaxDocuments.id, f.id));
    if (f.quarter) where.push(eq(withholdingTaxDocuments.quarter, f.quarter));
    const rows = await this.db
      .select({ d: withholdingTaxDocuments, code: accounts.code, accName: accounts.name, branchName: branches.name })
      .from(withholdingTaxDocuments)
      .innerJoin(accounts, eq(accounts.id, withholdingTaxDocuments.counter_account_id))
      .leftJoin(branches, eq(branches.id, withholdingTaxDocuments.branch_id))
      .where(and(...where))
      .orderBy(asc(withholdingTaxDocuments.doc_date), asc(withholdingTaxDocuments.created_at));
    return rows.map(({ d, code, accName, branchName }) => ({
      id: d.id,
      kind: d.kind as WhtKind,
      kindLabel: WHT_KIND_LABEL[d.kind as WhtKind],
      date: d.doc_date.toISOString().slice(0, 10),
      quarter: d.quarter,
      documentNumber: d.document_number,
      partyName: d.party_name,
      taxRegistrationNumber: d.tax_registration_number,
      supplierId: d.supplier_id,
      creditCustomerId: d.credit_customer_id,
      fromCustomerReceipt: !!d.credit_customer_document_id,
      branchName,
      baseAmount: round2(Number(d.base_amount)),
      rate: d.rate == null ? null : Number(d.rate),
      taxAmount: round2(Number(d.tax_amount)),
      counterAccount: { id: d.counter_account_id, code, name: accName },
      journalEntryId: d.journal_entry_id,
      status: d.status as "ACTIVE" | "VOIDED",
      voidReason: d.void_reason,
      notes: d.notes,
    }));
  }

  private async ledger(companyId: string, accountId: string, asOf: string, sign: "credit" | "debit"): Promise<number> {
    const res = await this.db.execute<{ bal: string }>(sql`
      select coalesce(sum(${sign === "credit" ? sql`l.credit - l.debit` : sql`l.debit - l.credit`}), 0) as bal
        from journal_entry_lines l join journal_entries je on je.id = l.journal_entry_id
       where je.company_id = ${companyId}::uuid and je.status in ('POSTED', 'REVERSED')
         and je.entry_date <= ${asOf}::date and l.account_id = ${accountId}::uuid`);
    return round2(Number(res.rows[0]?.bal ?? 0));
  }

  async report(companyId: string, quarter: string): Promise<WhtQuarterReport> {
    if (!QUARTER.test(quarter)) throw new AccountingInputError("الربع لازم يكون بالشكل YYYY-Q1");
    const blockers: string[] = [];
    const { payable, receivable } = await this.whtAccounts(companyId);
    if (!payable) blockers.push("حساب «ضرائب الخصم والتحصيل تحت حساب» مش متربط - اربطه من ربط الترحيل التلقائي");
    if (!receivable) blockers.push("حساب «ضرائب مخصومة لنا من العملاء» مش متربط - اربطه من ربط الترحيل التلقائي");

    const [prev] = await this.db
      .select({
        v: sql<string>`coalesce(sum(case ${withholdingTaxDocuments.kind} when 'WITHHELD_FROM_SUPPLIER' then ${withholdingTaxDocuments.tax_amount} when 'PAYMENT' then -${withholdingTaxDocuments.tax_amount} else 0 end), 0)`,
      })
      .from(withholdingTaxDocuments)
      .where(and(eq(withholdingTaxDocuments.company_id, companyId), eq(withholdingTaxDocuments.status, "ACTIVE"), sql`${withholdingTaxDocuments.quarter} < ${quarter}`));
    const documents = await this.listDocs(companyId, { quarter });
    const active = documents.filter((d) => d.status === "ACTIVE");
    const sum = (k: WhtKind) => round2(active.filter((d) => d.kind === k).reduce((s, d) => s + d.taxAmount, 0));
    const withheldFromSuppliers = sum("WITHHELD_FROM_SUPPLIER");
    const payments = sum("PAYMENT");
    const previousPayable = round2(Number(prev?.v ?? 0));

    const parties = new Map<string, WhtQuarterReport["byParty"][number]>();
    for (const d of active.filter((x) => x.kind === "WITHHELD_FROM_SUPPLIER")) {
      const key = `${d.partyName ?? ""}|${d.taxRegistrationNumber ?? ""}`;
      const p = parties.get(key) ?? { partyName: d.partyName ?? "", taxRegistrationNumber: d.taxRegistrationNumber, baseAmount: 0, taxAmount: 0, count: 0 };
      p.baseAmount = round2(p.baseAmount + d.baseAmount);
      p.taxAmount = round2(p.taxAmount + d.taxAmount);
      p.count += 1;
      parties.set(key, p);
    }
    const end = quarterEnd(quarter);
    return {
      quarter,
      previousPayable,
      withheldFromSuppliers,
      payments,
      closingPayable: round2(previousPayable + withheldFromSuppliers - payments),
      withheldByCustomers: sum("WITHHELD_BY_CUSTOMER"),
      byParty: [...parties.values()].sort((a, b) => b.taxAmount - a.taxAmount),
      ledgerPayable: payable ? await this.ledger(companyId, payable.id, end, "credit") : null,
      ledgerReceivable: receivable ? await this.ledger(companyId, receivable.id, end, "debit") : null,
      documents,
      blockers,
    };
  }
}
