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
import {
  accounts,
  costCenters,
  creditCustomerDocuments,
  creditCustomers,
  withholdingTaxDocuments,
} from "../../infrastructure/persistence/accounting.tables";
import { ReverseJournalEntryHandler } from "../commands/reverse-journal-entry.handler";
import { AccountingPostingService } from "./accounting-posting.service";
import { CostCenterService } from "./cost-center.service";
import { emptyAging, fifoAging, type AgingTotals } from "./credit-aging";
import { quarterOf } from "./withholding-tax.service";

const round2 = (n: number) => Math.round(n * 100) / 100;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);

export type CreditDocKind = "INVOICE" | "RECEIPT" | "CREDIT_NOTE";
const SOURCE: Record<CreditDocKind, string> = { INVOICE: "credit_invoice", RECEIPT: "credit_receipt", CREDIT_NOTE: "credit_note" };
const KIND_LABEL: Record<CreditDocKind, string> = { INVOICE: "فاتورة آجل", RECEIPT: "تحصيل من عميل", CREDIT_NOTE: "إشعار دائن" };
export const CUSTOMER_REF = "credit_customer";

export interface CreditCustomerInput {
  name: string;
  phone?: string | null;
  taxRegistrationNumber?: string | null;
  address?: string | null;
  creditLimit?: number | null;
  paymentTermsDays?: number;
  accountId?: string | null;
  isActive?: boolean;
  notes?: string | null;
}

export interface CreditCustomerView {
  id: string;
  name: string;
  phone: string | null;
  taxRegistrationNumber: string | null;
  address: string | null;
  creditLimit: number | null;
  paymentTermsDays: number;
  account: { id: string; code: string; name: string };
  isActive: boolean;
  notes: string | null;
  balance: number;
  overdue: number;
}

export interface CreditDocView {
  id: string;
  customerId: string;
  kind: CreditDocKind;
  kindLabel: string;
  date: string;
  dueDate: string | null;
  documentNumber: string | null;
  branchName: string | null;
  amount: number;
  withholdingAmount: number;
  counterAccount: { id: string; code: string; name: string };
  costCenter: { id: string; code: string; name: string } | null;
  journalEntryId: string;
  status: "ACTIVE" | "VOIDED";
  voidReason: string | null;
  description: string | null;
}

// عملاء الآجل: الفاتورة بتزوّد رصيد العميل، والتحصيل والإشعار الدائن بيقلّلوه.
// رصيد العميل بيتحسب من مستنداته الفعّالة، وكل سطر على حساب العملاء متعلّم بـ credit_customer عشان المطابقة مع الدفاتر.
@Injectable()
export class CreditCustomersService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ACCOUNT_REPOSITORY) private readonly accountRepo: AccountRepositoryPort,
    private readonly posting: AccountingPostingService,
    private readonly reverse: ReverseJournalEntryHandler,
    private readonly tx: TransactionService,
    private readonly costCenters: CostCenterService
  ) {}

  private async account(companyId: string, id: string, what: string) {
    const a = await this.accountRepo.findById(id);
    if (!a || a.companyId !== companyId) throw new AccountingInputError(`${what} مش من دليل الشركة دي`);
    if (!a.isPostable || !a.isActive) throw new AccountingInputError(`الحساب ${a.code} لازم يكون تفصيلي وفعّال`);
    return a;
  }

  private async customerRow(companyId: string, id: string) {
    const [c] = await this.db.select().from(creditCustomers).where(and(eq(creditCustomers.id, id), eq(creditCustomers.company_id, companyId))).limit(1);
    if (!c) throw new AccountingInputError("العميل مش موجود");
    return c;
  }

  private async values(companyId: string, input: CreditCustomerInput) {
    const name = input.name.trim();
    if (!name) throw new AccountingInputError("اسم العميل مطلوب");
    if (input.creditLimit != null && input.creditLimit < 0) throw new AccountingInputError("حد الائتمان مينفعش يكون سالب");
    const terms = input.paymentTermsDays ?? 30;
    if (!Number.isInteger(terms) || terms < 0 || terms > 365) throw new AccountingInputError("مدة السداد لازم تكون من 0 لـ 365 يوم");
    let accountId = input.accountId ?? null;
    if (!accountId) {
      const def = await this.posting.resolveAccount(POSTING_ROLE.CUSTOMER_RECEIVABLE, { companyId });
      if (!def) throw new AccountingConflictError("حساب العملاء مش متربط - اربطه من ربط الترحيل التلقائي أو اختار حساب للعميل");
      accountId = def.id;
    }
    const acc = await this.account(companyId, accountId, "حساب العميل");
    if (acc.accountType !== "ASSET") throw new AccountingInputError("حساب العميل لازم يكون حساب أصول (ذمم مدينة)");
    return {
      name,
      phone: input.phone?.trim() || null,
      tax_registration_number: input.taxRegistrationNumber?.trim() || null,
      address: input.address?.trim() || null,
      credit_limit: input.creditLimit == null ? null : round2(input.creditLimit),
      payment_terms_days: terms,
      account_id: acc.id,
      notes: input.notes?.trim() || null,
    };
  }

  private async assertNameFree(companyId: string, name: string, exceptId?: string) {
    const [dup] = await this.db
      .select({ id: creditCustomers.id })
      .from(creditCustomers)
      .where(and(eq(creditCustomers.company_id, companyId), eq(creditCustomers.name, name)))
      .limit(1);
    if (dup && dup.id !== exceptId) throw new AccountingConflictError(`فيه عميل اسمه «${name}» بالفعل`);
  }

  async create(companyId: string, input: CreditCustomerInput, by: string | null): Promise<CreditCustomerView> {
    const v = await this.values(companyId, input);
    await this.assertNameFree(companyId, v.name);
    const [row] = await this.db
      .insert(creditCustomers)
      .values({ ...v, company_id: companyId, is_active: input.isActive ?? true, created_by: by })
      .returning({ id: creditCustomers.id });
    auditDetail({ entityType: "credit_customers", entityId: row.id, after: { name: v.name, limit: v.credit_limit } });
    return (await this.list(companyId, row.id))[0];
  }

  async update(companyId: string, id: string, input: CreditCustomerInput): Promise<CreditCustomerView> {
    const cur = await this.customerRow(companyId, id);
    const v = await this.values(companyId, input);
    await this.assertNameFree(companyId, v.name, id);
    if (v.account_id !== cur.account_id) {
      const [used] = await this.db
        .select({ id: creditCustomerDocuments.id })
        .from(creditCustomerDocuments)
        .where(eq(creditCustomerDocuments.customer_id, id))
        .limit(1);
      if (used) throw new AccountingConflictError("مينفعش تغيّر حساب عميل عليه حركات");
    }
    await this.db.update(creditCustomers).set({ ...v, is_active: input.isActive ?? cur.is_active }).where(eq(creditCustomers.id, id));
    auditDetail({ entityType: "credit_customers", entityId: id, before: { name: cur.name, limit: cur.credit_limit }, after: { name: v.name, limit: v.credit_limit } });
    return (await this.list(companyId, id))[0];
  }

  private async activeDocs(companyId: string, customerId?: string) {
    const where = [eq(creditCustomerDocuments.company_id, companyId), eq(creditCustomerDocuments.status, "ACTIVE")];
    if (customerId) where.push(eq(creditCustomerDocuments.customer_id, customerId));
    return this.db
      .select({
        customerId: creditCustomerDocuments.customer_id,
        kind: creditCustomerDocuments.kind,
        date: creditCustomerDocuments.doc_date,
        due: creditCustomerDocuments.due_date,
        amount: creditCustomerDocuments.amount,
      })
      .from(creditCustomerDocuments)
      .where(and(...where));
  }

  private agingFor(docs: { kind: string; date: Date; due: Date | null; amount: number }[], asOf: string) {
    const upTo = docs.filter((d) => iso(d.date) <= asOf);
    const invoices = upTo.filter((d) => d.kind === "INVOICE").map((d) => ({ dueDate: iso(d.due ?? d.date), amount: Number(d.amount) }));
    const credits = upTo.filter((d) => d.kind !== "INVOICE").reduce((s, d) => s + Number(d.amount), 0);
    const totalInv = invoices.reduce((s, d) => s + d.amount, 0);
    return { ...fifoAging(invoices, credits, asOf), balance: round2(totalInv - credits) };
  }

  async list(companyId: string, onlyId?: string): Promise<CreditCustomerView[]> {
    const where = [eq(creditCustomers.company_id, companyId)];
    if (onlyId) where.push(eq(creditCustomers.id, onlyId));
    const rows = await this.db
      .select({ c: creditCustomers, code: accounts.code, accName: accounts.name })
      .from(creditCustomers)
      .innerJoin(accounts, eq(accounts.id, creditCustomers.account_id))
      .where(and(...where))
      .orderBy(asc(creditCustomers.name));
    const docs = await this.activeDocs(companyId, onlyId);
    const today = businessDateString();
    return rows.map(({ c, code, accName }) => {
      const a = this.agingFor(
        docs.filter((d) => d.customerId === c.id),
        today
      );
      return {
        id: c.id,
        name: c.name,
        phone: c.phone,
        taxRegistrationNumber: c.tax_registration_number,
        address: c.address,
        creditLimit: c.credit_limit == null ? null : Number(c.credit_limit),
        paymentTermsDays: c.payment_terms_days,
        account: { id: c.account_id, code, name: accName },
        isActive: c.is_active,
        notes: c.notes,
        balance: a.balance,
        overdue: a.overdue,
      };
    });
  }

  async addDocument(
    companyId: string,
    input: {
      customerId: string;
      kind: CreditDocKind;
      date: Date;
      dueDate?: Date | null;
      documentNumber?: string | null;
      branchId?: string | null;
      amount: number;
      withholdingAmount?: number;
      withholdingRate?: number | null;
      counterAccountId?: string | null;
      costCenterId?: string | null;
      description?: string | null;
      allowOverLimit?: boolean;
    },
    by: string | null
  ): Promise<CreditDocView> {
    const { kind } = input;
    const amount = round2(input.amount);
    const wht = kind === "RECEIPT" ? round2(input.withholdingAmount ?? 0) : 0;
    if (!(amount > 0)) throw new AccountingInputError("المبلغ لازم يكون أكبر من صفر");
    if (wht < 0 || wht >= amount) throw new AccountingInputError("الضريبة المخصومة لازم تكون أقل من مبلغ التحصيل");
    const dateS = iso(input.date);
    if (dateS > businessDateString()) throw new AccountingInputError("التاريخ في المستقبل");
    const branchId = input.branchId ?? null;
    if (branchId) {
      const [b] = await this.db.select({ companyId: branches.company_id }).from(branches).where(eq(branches.id, branchId)).limit(1);
      if (!b || b.companyId !== companyId) throw new AccountingInputError("الفرع مش تبع الشركة دي");
    }
    const costCenterId = kind === "RECEIPT" ? null : input.costCenterId ?? null;
    if (costCenterId && !(await this.costCenters.isUsable(companyId, costCenterId))) throw new AccountingInputError("مركز التكلفة مش موجود أو موقوف");

    const customer = await this.customerRow(companyId, input.customerId);
    if (!customer.is_active && kind === "INVOICE") throw new AccountingConflictError("العميل ده موقوف - فعّله الأول عشان تعمله فاتورة");

    let counterId = input.counterAccountId ?? null;
    if (!counterId && kind === "INVOICE") counterId = (await this.posting.resolveAccount(POSTING_ROLE.SALES_REVENUE, { companyId, branchId }))?.id ?? null;
    if (!counterId && kind === "CREDIT_NOTE") counterId = (await this.posting.resolveAccount(POSTING_ROLE.SALES_RETURNS, { companyId, branchId }))?.id ?? null;
    if (!counterId) throw new AccountingInputError(kind === "RECEIPT" ? "اختار الخزنة أو البنك اللي اتحصّل فيه" : "اختار الحساب المقابل");
    const counter = await this.account(companyId, counterId, "الحساب المقابل");
    if (counter.id === customer.account_id) throw new AccountingInputError("الحساب المقابل هو حساب العميل نفسه");
    if (kind === "INVOICE" && !["REVENUE", "EQUITY"].includes(counter.accountType))
      throw new AccountingInputError("الفاتورة لازم تكون على حساب إيراد (أو أرصدة افتتاحية لو ده رصيد قديم)");
    if (kind === "RECEIPT" && counter.accountType !== "ASSET") throw new AccountingInputError("التحصيل لازم يدخل خزنة أو بنك أو محفظة");

    let whtAccId: string | null = null;
    if (wht > 0) {
      const acc = await this.posting.resolveAccount(POSTING_ROLE.WHT_RECEIVABLE, { companyId });
      if (!acc) throw new AccountingConflictError("حساب «ضرائب مخصومة لنا من العملاء» مش متربط - اربطه من ربط الترحيل التلقائي");
      whtAccId = acc.id;
    }

    const id = randomUUID();
    const docNo = input.documentNumber?.trim() || null;
    const dueS = kind === "INVOICE" ? (input.dueDate ? iso(input.dueDate) : addDays(dateS, customer.payment_terms_days)) : null;
    if (dueS && dueS < dateS) throw new AccountingInputError("تاريخ الاستحقاق قبل تاريخ الفاتورة");
    const ref = { referenceType: CUSTOMER_REF, referenceId: customer.id };
    const desc = `${KIND_LABEL[kind]}${docNo ? ` رقم ${docNo}` : ""} - ${customer.name}${input.description?.trim() ? ` - ${input.description.trim()}` : ""}`;
    const lines =
      kind === "INVOICE"
        ? [
            { accountId: customer.account_id, debit: amount, credit: 0, ...ref },
            { accountId: counter.id, debit: 0, credit: amount, costCenterId },
          ]
        : kind === "RECEIPT"
          ? [
              { accountId: counter.id, debit: round2(amount - wht), credit: 0 },
              ...(whtAccId ? [{ accountId: whtAccId, debit: wht, credit: 0 }] : []),
              { accountId: customer.account_id, debit: 0, credit: amount, ...ref },
            ]
          : [
              { accountId: counter.id, debit: amount, credit: 0, costCenterId },
              { accountId: customer.account_id, debit: 0, credit: amount, ...ref },
            ];

    return this.tx.run(async () => {
      // قفل العميل عشان حد الائتمان مايتعدّاش بفاتورتين في نفس اللحظة
      await this.tx.lockRow("credit_customers", customer.id);
      if (kind === "INVOICE" && customer.credit_limit != null && !input.allowOverLimit) {
        const { balance } = this.agingFor(await this.activeDocs(companyId, customer.id), "9999-12-31");
        const limit = Number(customer.credit_limit);
        if (round2(balance + amount) > limit)
          throw new AccountingConflictError(`الفاتورة دي هتعدّي حد الائتمان (${limit}) - الرصيد الحالي ${balance}. لو موافق علّم «تجاوز الحد»`);
      }
      const entry = JournalEntry.register({
        companyId,
        entryDate: input.date,
        sourceType: SOURCE[kind],
        sourceId: id,
        branchId,
        description: desc,
        lines,
        createdBy: by,
      });
      await this.posting.postOnce(entry);
      await this.db.insert(creditCustomerDocuments).values({
        id,
        company_id: companyId,
        customer_id: customer.id,
        kind,
        doc_date: input.date,
        due_date: dueS ? new Date(`${dueS}T00:00:00.000Z`) : null,
        document_number: docNo,
        branch_id: branchId,
        amount,
        withholding_amount: wht,
        counter_account_id: counter.id,
        cost_center_id: costCenterId,
        journal_entry_id: entry.id,
        description: input.description?.trim() || null,
        created_by: by,
      });
      if (whtAccId) {
        // الخصم بيظهر في تقرير ضرايب الخصم كمان (نموذج 41 اللي العميل بيديهولنا)
        await this.db.insert(withholdingTaxDocuments).values({
          id: randomUUID(),
          company_id: companyId,
          kind: "WITHHELD_BY_CUSTOMER",
          doc_date: input.date,
          quarter: quarterOf(dateS),
          document_number: docNo,
          party_name: customer.name,
          tax_registration_number: customer.tax_registration_number,
          credit_customer_id: customer.id,
          credit_customer_document_id: id,
          branch_id: branchId,
          base_amount: amount,
          rate: input.withholdingRate ?? round2((wht / amount) * 100),
          tax_amount: wht,
          counter_account_id: customer.account_id,
          journal_entry_id: entry.id,
          created_by: by,
        });
      }
      auditDetail({ entityType: "credit_customer_documents", entityId: id, after: { kind, customer: customer.name, amount, wht } });
      return (await this.documents(companyId, { id }))[0];
    });
  }

  async voidDocument(companyId: string, id: string, reason: string, by: string | null): Promise<void> {
    if (!reason.trim()) throw new AccountingInputError("لازم تكتب سبب الإلغاء");
    await this.tx.run(async () => {
      if (!(await this.tx.lockRow("credit_customer_documents", id))) throw new AccountingInputError("المستند مش موجود");
      const [doc] = await this.db
        .select()
        .from(creditCustomerDocuments)
        .where(and(eq(creditCustomerDocuments.id, id), eq(creditCustomerDocuments.company_id, companyId)))
        .limit(1);
      if (!doc) throw new AccountingInputError("المستند مش موجود");
      if (doc.status === "VOIDED") throw new AccountingConflictError("المستند ملغي بالفعل");
      await this.reverse.execute({
        entryId: doc.journal_entry_id,
        reversedBy: by,
        reason: `إلغاء ${KIND_LABEL[doc.kind as CreditDocKind]}: ${reason.trim()}`,
        allowProtectedSource: true,
      });
      const voided = { status: "VOIDED", voided_by: by, voided_at: new Date(), void_reason: reason.trim() };
      await this.db.update(creditCustomerDocuments).set(voided).where(eq(creditCustomerDocuments.id, id));
      await this.db
        .update(withholdingTaxDocuments)
        .set(voided)
        .where(and(eq(withholdingTaxDocuments.credit_customer_document_id, id), eq(withholdingTaxDocuments.status, "ACTIVE")));
      auditDetail({ entityType: "credit_customer_documents", entityId: id, before: { status: "ACTIVE" }, after: { status: "VOIDED", reason } });
    });
  }

  async documents(companyId: string, f: { id?: string; customerId?: string }): Promise<CreditDocView[]> {
    const where = [eq(creditCustomerDocuments.company_id, companyId)];
    if (f.id) where.push(eq(creditCustomerDocuments.id, f.id));
    if (f.customerId) where.push(eq(creditCustomerDocuments.customer_id, f.customerId));
    const rows = await this.db
      .select({ d: creditCustomerDocuments, code: accounts.code, accName: accounts.name, branchName: branches.name, cc: costCenters })
      .from(creditCustomerDocuments)
      .innerJoin(accounts, eq(accounts.id, creditCustomerDocuments.counter_account_id))
      .leftJoin(branches, eq(branches.id, creditCustomerDocuments.branch_id))
      .leftJoin(costCenters, eq(costCenters.id, creditCustomerDocuments.cost_center_id))
      .where(and(...where))
      .orderBy(asc(creditCustomerDocuments.doc_date), asc(creditCustomerDocuments.created_at));
    return rows.map(({ d, code, accName, branchName, cc }) => ({
      id: d.id,
      customerId: d.customer_id,
      kind: d.kind as CreditDocKind,
      kindLabel: KIND_LABEL[d.kind as CreditDocKind],
      date: iso(d.doc_date),
      dueDate: d.due_date ? iso(d.due_date) : null,
      documentNumber: d.document_number,
      branchName,
      amount: round2(Number(d.amount)),
      withholdingAmount: round2(Number(d.withholding_amount)),
      counterAccount: { id: d.counter_account_id, code, name: accName },
      costCenter: cc ? { id: cc.id, code: cc.code, name: cc.name } : null,
      journalEntryId: d.journal_entry_id,
      status: d.status as "ACTIVE" | "VOIDED",
      voidReason: d.void_reason,
      description: d.description,
    }));
  }

  /** كشف حساب العميل: رصيد أول المدة + الحركات برصيد متحرك (الملغي بيظهر بس مش بيتحسب) */
  async statement(companyId: string, customerId: string, from: string, to: string) {
    if (from > to) throw new AccountingInputError("تاريخ البداية بعد تاريخ النهاية");
    const customer = (await this.list(companyId, customerId))[0];
    if (!customer) throw new AccountingInputError("العميل مش موجود");
    const all = await this.documents(companyId, { customerId });
    const sign = (d: CreditDocView) => (d.kind === "INVOICE" ? d.amount : -d.amount);
    const opening = round2(all.filter((d) => d.status === "ACTIVE" && d.date < from).reduce((s, d) => s + sign(d), 0));
    let running = opening;
    const lines = all
      .filter((d) => d.date >= from && d.date <= to)
      .map((d) => {
        if (d.status === "ACTIVE") running = round2(running + sign(d));
        return { ...d, debit: d.kind === "INVOICE" ? d.amount : 0, credit: d.kind === "INVOICE" ? 0 : d.amount, balance: running };
      });
    return { customer, from, to, opening, lines, closing: running };
  }

  /** أعمار الديون لكل العملاء في تاريخ معيّن + رصيدهم في الدفاتر للمطابقة */
  async aging(companyId: string, asOf: string) {
    const customers = await this.list(companyId);
    const docs = await this.activeDocs(companyId);
    const ledger = await this.db.execute<{ ref: string; bal: string }>(sql`
      select l.reference_id as ref, sum(l.debit - l.credit) as bal
        from journal_entry_lines l join journal_entries je on je.id = l.journal_entry_id
       where je.company_id = ${companyId}::uuid and je.status in ('POSTED', 'REVERSED')
         and je.entry_date <= ${asOf}::date and l.reference_type = ${CUSTOMER_REF}
       group by l.reference_id`);
    const ledgerBy = new Map(ledger.rows.map((r) => [r.ref, round2(Number(r.bal))]));
    const totals: AgingTotals & { balance: number } = { ...emptyAging(), balance: 0 };
    const rows = customers
      .map((c) => {
        const a = this.agingFor(
          docs.filter((d) => d.customerId === c.id),
          asOf
        );
        return {
          customerId: c.id,
          name: c.name,
          paymentTermsDays: c.paymentTermsDays,
          creditLimit: c.creditLimit,
          balance: a.balance,
          ...a.buckets,
          unappliedCredit: a.credit,
          ledgerBalance: ledgerBy.get(c.id) ?? 0,
        };
      })
      .filter((r) => r.balance !== 0 || r.ledgerBalance !== 0);
    for (const r of rows) {
      for (const k of Object.keys(emptyAging()) as (keyof AgingTotals)[]) totals[k] = round2(totals[k] + r[k]);
      totals.balance = round2(totals.balance + r.balance);
    }
    return { asOf, rows, totals };
  }
}
