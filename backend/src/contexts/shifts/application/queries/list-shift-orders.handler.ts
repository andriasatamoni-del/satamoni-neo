import { Inject, Injectable } from "@nestjs/common";
import type { PageRequest } from "../../../../shared/http/list-query.dto";
import { ShiftNotFoundError } from "../../domain/errors";
import { CASHIER_SHIFT_REPOSITORY, type CashierShiftRepositoryPort } from "../../domain/ports/cashier-shift-repository.port";
import { SHIFT_RECONCILIATION_READER, type ShiftReconciliationReaderPort } from "../../domain/ports/shift-reconciliation-reader.port";
import type { ShiftOrderLine } from "../../domain/shift-payment-summary";
import { shiftWindowOf } from "./shift-window";

@Injectable()
export class ListShiftOrdersHandler {
  constructor(
    @Inject(CASHIER_SHIFT_REPOSITORY) private readonly shifts: CashierShiftRepositoryPort,
    @Inject(SHIFT_RECONCILIATION_READER) private readonly reader: ShiftReconciliationReaderPort
  ) {}

  async execute(shiftId: string, page: PageRequest): Promise<{ orders: ShiftOrderLine[]; total: number }> {
    const shift = await this.shifts.findById(shiftId);
    if (!shift) throw new ShiftNotFoundError();
    return this.reader.ordersPage(shiftWindowOf(shift), page);
  }
}
