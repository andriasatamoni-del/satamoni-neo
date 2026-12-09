import { Inject, Injectable } from "@nestjs/common";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { auditDetail } from "../../../../shared/audit/audit-context";
import {
  ACCOUNTING_PERIOD_REPOSITORY,
  type AccountingPeriodRepositoryPort,
} from "../../domain/ports/accounting-period-repository.port";
import { ACCOUNTING_REPORTS_READER, type AccountingReportsReaderPort } from "../../domain/ports/accounting-reports-reader.port";
import { FISCAL_YEAR_CLOSING_REPOSITORY, type FiscalYearClosingRepositoryPort } from "../../domain/ports/fiscal-year-closing-repository.port";
import { POSTING_ROLE } from "../../domain/posting-role";
import { FiscalYearNotClosedError, FiscalYearReopenBlockedError } from "../../domain/errors";
import { ReverseJournalEntryHandler } from "../commands/reverse-journal-entry.handler";
import { AccountingPostingService } from "./accounting-posting.service";

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface FiscalYearPreview {
  year: number;
  closed: { netIncome: number; closedAt: string; journalEntryId: string } | null;
  openMonths: number[];
  revenue: number;
  cogs: number;
  expenses: number;
  netIncome: number;
  lineCount: number;
  retainedEarnings: { code: string; name: string } | null;
  /** قيد الإقفال بيتسجّل في 1 يناير من السنة اللي بعدها، فالشهر ده لازم يكون مفتوح */
  closingDate: string;
  closingMonthClosed: boolean;
  blockers: string[];
  /** أحدث سنة مقفولة بعد السنة دي (لو موجودة إعادة الفتح ممنوعة) */
  laterClosedYear: number | null;
}

// شاشة إقفال السنة: معاينة اللي هيحصل قبل الإقفال (صافي الربح، الشهور المفتوحة، حساب الأرباح المرحّلة)،
// وإعادة فتح سنة اتقفلت بالغلط بعكس قيد الإقفال وشيل سجله - لآخر سنة مقفولة بس.
@Injectable()
export class FiscalYearService {
  constructor(
    @Inject(FISCAL_YEAR_CLOSING_REPOSITORY) private readonly closings: FiscalYearClosingRepositoryPort,
    @Inject(ACCOUNTING_PERIOD_REPOSITORY) private readonly periods: AccountingPeriodRepositoryPort,
    @Inject(ACCOUNTING_REPORTS_READER) private readonly reports: AccountingReportsReaderPort,
    private readonly posting: AccountingPostingService,
    private readonly reverse: ReverseJournalEntryHandler,
    private readonly tx: TransactionService
  ) {}

  async preview(companyId: string, year: number): Promise<FiscalYearPreview> {
    const closing = await this.closings.findByYear(companyId, year);
    const closedMonths = new Set((await this.periods.list({ year })).filter((p) => p.status === "CLOSED").map((p) => p.month));
    const openMonths = Array.from({ length: 12 }, (_, i) => i + 1).filter((m) => !closedMonths.has(m));
    const nextJanuaryClosed = (await this.periods.list({ year: year + 1 })).some((p) => p.month === 1 && p.status === "CLOSED");

    const statement = await this.reports.incomeStatement(new Date(Date.UTC(year, 0, 1)), new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999)), null, companyId);
    const sum = (xs: { amount: number }[]) => round2(xs.reduce((s, x) => s + x.amount, 0));
    const retained = await this.posting.resolveAccount(POSTING_ROLE.RETAINED_EARNINGS, { companyId });
    const lineCount = statement.revenueLines.length + statement.cogsLines.length + statement.expenseLines.length;
    const laterClosedYear = await this.laterClosedYear(companyId, year);

    const blockers: string[] = [];
    if (!closing) {
      if (openMonths.length) blockers.push(`لازم تقفل كل شهور السنة الأول - المفتوح: ${openMonths.join("، ")}`);
      if (lineCount === 0) blockers.push("مفيش إيرادات أو مصروفات مرحّلة في السنة دي");
      if (!retained && round2(statement.netIncome) !== 0) blockers.push("حساب الأرباح المرحّلة مش متربط - اربطه من ربط الترحيل التلقائي");
      if (nextJanuaryClosed) blockers.push(`شهر يناير ${year + 1} مقفول، وقيد الإقفال بيتسجّل فيه - افتحه الأول`);
    }

    return {
      year,
      closed: closing ? { netIncome: closing.netIncome, closedAt: closing.closedAt.toISOString(), journalEntryId: closing.journalEntryId } : null,
      openMonths,
      revenue: sum(statement.revenueLines),
      cogs: sum(statement.cogsLines),
      expenses: sum(statement.expenseLines),
      netIncome: round2(statement.netIncome),
      lineCount,
      retainedEarnings: retained ? { code: retained.code, name: retained.name } : null,
      closingDate: `${year + 1}-01-01`,
      closingMonthClosed: nextJanuaryClosed,
      blockers,
      laterClosedYear,
    };
  }

  async reopen(companyId: string, year: number, by: string | null, reason: string): Promise<{ year: number; reversalEntryId: string }> {
    return this.tx.run(async () => {
      const closing = await this.closings.findByYear(companyId, year);
      if (!closing) throw new FiscalYearNotClosedError(year);
      const later = await this.laterClosedYear(companyId, year);
      if (later !== null) throw new FiscalYearReopenBlockedError(year, later);

      auditDetail({ entityType: "fiscal_year_closings", entityId: `${companyId}:${year}`, before: { year, netIncome: closing.netIncome }, reason });
      const reversal = await this.reverse.execute({
        entryId: closing.journalEntryId,
        reversedBy: by,
        reason: `إعادة فتح سنة ${year} - ${reason}`,
        allowProtectedSource: true,
      });
      await this.closings.remove(companyId, year);
      return { year, reversalEntryId: reversal.id };
    });
  }

  private async laterClosedYear(companyId: string, year: number): Promise<number | null> {
    const later = (await this.closings.list()).filter((c) => c.companyId === companyId && c.year > year).map((c) => c.year);
    return later.length ? Math.max(...later) : null;
  }
}
