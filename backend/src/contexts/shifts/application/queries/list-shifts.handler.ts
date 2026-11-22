import { Inject, Injectable } from "@nestjs/common";
import { CashierShift } from "../../domain/cashier-shift.aggregate";
import { CASHIER_SHIFT_REPOSITORY, type CashierShiftRepositoryPort, type ShiftListFilter } from "../../domain/ports/cashier-shift-repository.port";
import type { PageRequest } from "../../../../shared/http/list-query.dto";
import { SHIFT_RECONCILIATION_READER, type ShiftReconciliationReaderPort } from "../../domain/ports/shift-reconciliation-reader.port";

@Injectable()
export class ListShiftsHandler {
  constructor(
    @Inject(CASHIER_SHIFT_REPOSITORY) private readonly shifts: CashierShiftRepositoryPort,
    @Inject(SHIFT_RECONCILIATION_READER) private readonly reader: ShiftReconciliationReaderPort
  ) {}

  async execute(filter: ShiftListFilter, page: PageRequest): Promise<{ shifts: CashierShift[]; total: number; userNames: Map<string, string> }> {
    const { shifts, total } = await this.shifts.list(filter, page);
    const userNames = await this.reader.userNames(shifts.map((shift) => shift.userId));
    return { shifts, total, userNames };
  }

  async currentForUser(userId: string): Promise<CashierShift | null> {
    return this.shifts.findActiveByUserId(userId);
  }
}
