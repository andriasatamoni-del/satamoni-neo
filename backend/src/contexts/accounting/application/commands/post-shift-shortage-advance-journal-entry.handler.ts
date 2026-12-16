import { Injectable } from "@nestjs/common";
import { JournalEntry } from "../../domain/journal-entry.aggregate";
import type { ShiftShortageChargedEvent } from "../../../shifts/domain/events/shift-shortage-charged.event";
import type { PayrollAdjustmentCancelledEvent } from "../../../hr-payroll/domain/events/payroll-adjustment-cancelled.event";
import { AccountingPostingService } from "../services/accounting-posting.service";
import { POSTING_ROLE } from "../../domain/posting-role";

export const SHIFT_SHORTAGE_ADVANCE_SOURCE = "shift_shortage_advance";

// قفل الشيفت رحّل العجز مصروف (مدين فروق الكاش / دائن النقدية). لما المحاسب يحمّله على الكاشير كسلفة، الشركة مش هي
// اللي اتحمّلته: مدين سلف العاملين / دائن فروق الكاش. السلفة بتتقفل بعدين في قيد الرواتب لما تتخصم من المرتب.
// المصدر هو id السلفة (payroll_adjustments) عشان قيد الرواتب وإلغاء السلفة يلاقوه.
@Injectable()
export class PostShiftShortageAdvanceJournalEntryHandler {
  constructor(private readonly posting: AccountingPostingService) {}

  async handle(event: ShiftShortageChargedEvent): Promise<void> {
    if (event.amount <= 0) return;
    const acc = await this.posting.requireAccounts(
      [POSTING_ROLE.EMPLOYEE_ADVANCES, POSTING_ROLE.CASH_VARIANCE],
      { branchId: event.branchId },
      SHIFT_SHORTAGE_ADVANCE_SOURCE,
      event.adjustmentId
    );
    if (!acc) return;
    const amount = Math.round(event.amount * 100) / 100;
    const entry = JournalEntry.register({
      companyId: acc.companyId,
      sourceType: SHIFT_SHORTAGE_ADVANCE_SOURCE,
      sourceId: event.adjustmentId,
      branchId: event.branchId,
      description: `تحميل عجز شيفت #${event.shiftId} على الكاشير كسلفة`,
      lines: [
        { accountId: acc[POSTING_ROLE.EMPLOYEE_ADVANCES].id, debit: amount, credit: 0 },
        { accountId: acc[POSTING_ROLE.CASH_VARIANCE].id, debit: 0, credit: amount },
      ],
      createdBy: event.chargedBy,
    });
    await this.posting.postOnce(entry);
  }

  // إلغاء السلفة قبل ما تتخصم: العجز يرجع مصروف على الشركة زي ما كان وقت قفل الشيفت
  async reverse(event: PayrollAdjustmentCancelledEvent): Promise<void> {
    await this.posting.reverseBySource(
      SHIFT_SHORTAGE_ADVANCE_SOURCE,
      event.adjustmentId,
      event.cancelledBy,
      `إلغاء سلفة عجز شيفت${event.reason ? ` - ${event.reason}` : ""}`
    );
  }
}
