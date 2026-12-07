import { Injectable } from "@nestjs/common";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import type { PaymentAdjustmentApprovedEvent } from "../../../payment-control/domain/events/payment-adjustment-approved.event";
import { AccountingPostingService } from "../services/accounting-posting.service";
import { SalePostingAccountsService } from "../services/sale-posting-accounts.service";
import { POSTING_ROLE } from "../../domain/posting-role";

const round2 = (n: number) => Math.round(n * 100) / 100;

// تعديل دفعة معتمد: لو طريقة الدفع اتغيّرت، المبلغ بيتنقل من حساب التحصيل القديم للجديد (مثلاً من الكاش لإنستاباي)،
// ولو المبلغ اتغيّر، الفرق بيروح لفروق الكاش والتقفيل.
@Injectable()
export class PostPaymentAdjustmentJournalEntryHandler {
  constructor(
    private readonly posting: AccountingPostingService,
    private readonly sale: SalePostingAccountsService
  ) {}

  async handle(event: PaymentAdjustmentApprovedEvent, opts?: { entryDate?: Date }): Promise<void> {
    const delta = round2(event.newAmount - event.previousAmount);
    const methodChanged = event.newPaymentMethodId !== event.previousPaymentMethodId;
    if (Math.abs(delta) < 0.005 && !methodChanged) return;

    const acc = await this.posting.requireAccounts([POSTING_ROLE.CASH, POSTING_ROLE.CASH_VARIANCE], { branchId: event.branchId }, "payment_adjustment", event.requestId);
    if (!acc) return;
    const cash = acc[POSTING_ROLE.CASH];
    const variance = acc[POSTING_ROLE.CASH_VARIANCE];

    const order = await this.sale.orderFacts(event.orderId);
    const source = order?.source ?? null;
    const roleOf = async (paymentMethodId: string) =>
      this.sale.accountFor(this.sale.receivingRole({ source, ...(await this.sale.paymentMethodFacts(paymentMethodId)) }), cash, event.branchId);

    // القيود اللي اترحّلت قبل توزيع البيع كانت كلها على الكاش - لو الحساب القديم المتوقع ماتقيّدش عليه حاجة للطلب ده يبقى الفلوس في الكاش
    let oldAccount = await roleOf(event.previousPaymentMethodId);
    if (oldAccount.id !== cash.id && !(await this.sale.orderHasDebitOn(event.orderId, oldAccount.id))) oldAccount = cash;
    const newAccount = await roleOf(event.newPaymentMethodId);

    const ref = { referenceType: "order", referenceId: event.orderId };
    const lines: { accountId: string; debit: number; credit: number; referenceType: string; referenceId: string }[] = [];
    if (oldAccount.id === newAccount.id) {
      if (Math.abs(delta) < 0.005) return;
      const amount = Math.abs(delta);
      if (delta > 0) lines.push({ accountId: newAccount.id, debit: amount, credit: 0, ...ref }, { accountId: variance.id, debit: 0, credit: amount, ...ref });
      else lines.push({ accountId: variance.id, debit: amount, credit: 0, ...ref }, { accountId: newAccount.id, debit: 0, credit: amount, ...ref });
    } else {
      if (event.newAmount > 0) lines.push({ accountId: newAccount.id, debit: round2(event.newAmount), credit: 0, ...ref });
      if (delta < 0) lines.push({ accountId: variance.id, debit: Math.abs(delta), credit: 0, ...ref });
      if (event.previousAmount > 0) lines.push({ accountId: oldAccount.id, debit: 0, credit: round2(event.previousAmount), ...ref });
      if (delta > 0) lines.push({ accountId: variance.id, debit: 0, credit: delta, ...ref });
    }
    if (lines.length < 2) return;

    const entry = JournalEntry.register({
      companyId: acc.companyId,
      sourceType: "payment_adjustment",
      sourceId: event.requestId,
      branchId: event.branchId,
      entryDate: opts?.entryDate,
      description: methodChanged
        ? `تعديل دفعة معتمد - الطلب ${event.orderId}: تغيير طريقة الدفع${Math.abs(delta) >= 0.005 ? ` والمبلغ من ${event.previousAmount} إلى ${event.newAmount}` : ""}`
        : `تصحيح مبلغ دفعة بعد اعتماد تعديل - الطلب ${event.orderId} (من ${event.previousAmount} إلى ${event.newAmount})`,
      lines,
      createdBy: event.approvedBy,
    });
    await this.posting.postOnce(entry);
  }
}
