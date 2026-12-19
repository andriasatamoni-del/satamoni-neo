import { Inject, Injectable } from "@nestjs/common";
import { desc, eq } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { CashDrawerEntry, type CashDrawerEntryType } from "../../domain/cash-drawer-entry.aggregate";
import type { CashDrawerEntryRepositoryPort } from "../../domain/ports/cash-drawer-entry-repository.port";
import { cashDrawerEntries } from "./shifts.tables";

@Injectable()
export class CashDrawerEntryRepository implements CashDrawerEntryRepositoryPort {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async save(entry: CashDrawerEntry): Promise<void> {
    const row = {
      id: entry.id,
      shift_id: entry.shiftId,
      branch_id: entry.branchId,
      user_id: entry.userId,
      entry_type: entry.entryType,
      amount: entry.amount,
      label: entry.label,
      notes: entry.notes,
      lines: entry.lines,
      vendor_name: entry.vendorName,
      invoice_number: entry.invoiceNumber,
      created_by: entry.createdBy,
      created_at: entry.createdAt,
      status: entry.status,
      approved_by: entry.approvedBy,
      approved_at: entry.approvedAt,
      updated_at: entry.updatedAt,
    };
    const { id: _id, created_by: _createdBy, created_at: _createdAt, ...changes } = row;
    await this.db.insert(cashDrawerEntries).values(row).onConflictDoUpdate({ target: cashDrawerEntries.id, set: changes });
  }

  async findById(id: string): Promise<CashDrawerEntry | null> {
    const [row] = await this.db.select().from(cashDrawerEntries).where(eq(cashDrawerEntries.id, id)).limit(1);
    return row ? this.toDomain(row) : null;
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(cashDrawerEntries).where(eq(cashDrawerEntries.id, id));
  }

  async listByShift(shiftId: string): Promise<CashDrawerEntry[]> {
    const rows = await this.db
      .select()
      .from(cashDrawerEntries)
      .where(eq(cashDrawerEntries.shift_id, shiftId))
      .orderBy(desc(cashDrawerEntries.created_at));
    return rows.map((row) => this.toDomain(row));
  }

  private toDomain(row: typeof cashDrawerEntries.$inferSelect): CashDrawerEntry {
    return CashDrawerEntry.reconstitute(row.id, {
      shiftId: row.shift_id,
      branchId: row.branch_id,
      userId: row.user_id,
      entryType: row.entry_type as CashDrawerEntryType,
      amount: Number(row.amount),
      label: row.label,
      notes: row.notes,
      lines: row.lines ?? [],
      vendorName: row.vendor_name,
      invoiceNumber: row.invoice_number,
      createdBy: row.created_by,
      createdAt: row.created_at,
      status: row.status === "approved" ? "approved" : "draft",
      approvedBy: row.approved_by,
      approvedAt: row.approved_at,
      updatedAt: row.updated_at,
    });
  }
}
