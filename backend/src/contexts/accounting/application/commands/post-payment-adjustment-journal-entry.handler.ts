import { Injectable } from "@nestjs/common";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import type { PaymentAdjustmentApprovedEvent } from "../../../payment-control/domain/events/payment-adjustment-approved.event";
import { AccountingPostingService } from "../services/accounting-posting.service";
import { POSTING_ROLE } from "../../domain/posting-role";


@Injectable()
export class PostPaymentAdjustmentJournalEntryHandler {
  constructor(private readonly posting: AccountingPostingService) {}

  async handle(event: PaymentAdjustmentApprovedEvent, opts?: { entryDate?: Date }): Promise<void> {
    const delta = Math.round((event.newAmount - event.previousAmount) * 100) / 100;
    if (Math.abs(delta) < 0.005) return;

    const acc = await this.posting.requireAccounts([POSTING_ROLE.CASH, POSTING_ROLE.CASH_VARIANCE], { branchId: event.branchId }, "payment_adjustment", event.requestId);
    if (!acc) return;

    const amount = Math.abs(delta);
    const increased = delta > 0;
    const entry = JournalEntry.register({
      companyId: acc.companyId,
      sourceType: "payment_adjustment",
      sourceId: event.requestId,
      branchId: event.branchId,
      entryDate: opts?.entryDate,
      description: `تصحيح مبلغ دفعة بعد اعتماد تعديل - الطلب ${event.orderId} (من ${event.previousAmount} إلى ${event.newAmount})`,
      lines: increased
        ? [
            { accountId: acc[POSTING_ROLE.CASH].id, debit: amount, credit: 0, referenceType: "order", referenceId: event.orderId },
            { accountId: acc[POSTING_ROLE.CASH_VARIANCE].id, debit: 0, credit: amount, referenceType: "order", referenceId: event.orderId },
          ]
        : [
            { accountId: acc[POSTING_ROLE.CASH_VARIANCE].id, debit: amount, credit: 0, referenceType: "order", referenceId: event.orderId },
            { accountId: acc[POSTING_ROLE.CASH].id, debit: 0, credit: amount, referenceType: "order", referenceId: event.orderId },
          ],
      createdBy: event.approvedBy,
    });
    await this.posting.postOnce(entry);
  }
}
