import { Inject, Injectable } from "@nestjs/common";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { paginate, totalOf } from "../../../../shared/database/pagination";
import type { PageRequest } from "../../../../shared/http/list-query.dto";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { OpeningBalance, type OpeningBalanceStatus } from "../../domain/opening-balance.aggregate";
import type {
  EffectiveOpeningBalanceItem,
  OpeningBalanceListFilter,
  OpeningBalanceRepositoryPort,
  OpeningBalanceSummary,
} from "../../domain/ports/opening-balance-repository.port";
import { openingBalanceLines, openingBalances } from "./inventory.tables";

@Injectable()
export class OpeningBalanceRepository implements OpeningBalanceRepositoryPort {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async save(document: OpeningBalance): Promise<void> {
    await this.db.transaction(async (tx) => {
      const header = {
        branch_id: document.branchId,
        balance_date: document.balanceDate,
        status: document.status,
        notes: document.notes,
        total_value: document.totalValue,
        updated_at: document.updatedAt,
        posted_by: document.postedBy,
        posted_at: document.postedAt,
        reversed_by: document.reversedBy,
        reversed_at: document.reversedAt,
        reversal_reason: document.reversalReason,
      };
      await tx
        .insert(openingBalances)
        .values({ id: document.id, created_by: document.createdBy, created_at: document.createdAt, ...header })
        .onConflictDoUpdate({ target: openingBalances.id, set: header });

      await tx.delete(openingBalanceLines).where(eq(openingBalanceLines.opening_balance_id, document.id));
      if (document.lines.length === 0) return;
      await tx.insert(openingBalanceLines).values(
        document.lines.map((line) => ({
          id: line.id,
          opening_balance_id: document.id,
          branch_id: document.branchId,
          inventory_item_id: line.inventoryItemId,
          quantity: line.quantity,
          unit_cost: line.unitCost,
          total_value: line.totalValue,
          is_effective: document.isEffective,
          movement_id: line.movementId,
          reversal_movement_id: line.reversalMovementId,
        }))
      );
    });
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(openingBalances).where(eq(openingBalances.id, id));
  }

  async findById(id: string): Promise<OpeningBalance | null> {
    const [row] = await this.db.select().from(openingBalances).where(eq(openingBalances.id, id)).limit(1);
    if (!row) return null;
    const lines = await this.db
      .select()
      .from(openingBalanceLines)
      .where(eq(openingBalanceLines.opening_balance_id, id))
      .orderBy(asc(openingBalanceLines.inventory_item_id));
    return OpeningBalance.reconstitute(row.id, {
      branchId: row.branch_id,
      balanceDate: row.balance_date,
      status: row.status as OpeningBalanceStatus,
      notes: row.notes,
      lines: lines.map((l) => ({
        id: l.id,
        inventoryItemId: l.inventory_item_id,
        quantity: Number(l.quantity),
        unitCost: Number(l.unit_cost),
        totalValue: Number(l.total_value),
        movementId: l.movement_id,
        reversalMovementId: l.reversal_movement_id,
      })),
      createdBy: row.created_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      postedBy: row.posted_by,
      postedAt: row.posted_at,
      reversedBy: row.reversed_by,
      reversedAt: row.reversed_at,
      reversalReason: row.reversal_reason,
    });
  }

  async list(filter: OpeningBalanceListFilter, page?: PageRequest): Promise<{ rows: OpeningBalanceSummary[]; total: number }> {
    const where = and(
      filter.branchId ? eq(openingBalances.branch_id, filter.branchId) : undefined,
      filter.status ? eq(openingBalances.status, filter.status) : undefined
    );
    const lineCount = this.db
      .select({ opening_balance_id: openingBalanceLines.opening_balance_id, n: count().as("n") })
      .from(openingBalanceLines)
      .groupBy(openingBalanceLines.opening_balance_id)
      .as("line_counts");
    const query = this.db
      .select({ header: openingBalances, lineCount: lineCount.n })
      .from(openingBalances)
      .leftJoin(lineCount, eq(lineCount.opening_balance_id, openingBalances.id))
      .where(where)
      .orderBy(desc(openingBalances.created_at), desc(openingBalances.id))
      .$dynamic();
    const { rows, total } = await paginate(query, page, async () => totalOf(await this.db.select({ total: count() }).from(openingBalances).where(where)));
    return {
      rows: rows.map(({ header, lineCount: n }) => ({
        id: header.id,
        branchId: header.branch_id,
        balanceDate: header.balance_date,
        status: header.status as OpeningBalanceStatus,
        notes: header.notes,
        totalValue: Number(header.total_value),
        lineCount: Number(n ?? 0),
        createdBy: header.created_by,
        createdAt: header.created_at,
        postedAt: header.posted_at,
        reversedAt: header.reversed_at,
        reversalReason: header.reversal_reason,
      })),
      total,
    };
  }

  async listEffectiveItems(branchId: string, inventoryItemIds?: string[]): Promise<EffectiveOpeningBalanceItem[]> {
    if (inventoryItemIds && inventoryItemIds.length === 0) return [];
    const rows = await this.db
      .select({
        inventoryItemId: openingBalanceLines.inventory_item_id,
        openingBalanceId: openingBalanceLines.opening_balance_id,
        quantity: openingBalanceLines.quantity,
        unitCost: openingBalanceLines.unit_cost,
        balanceDate: openingBalances.balance_date,
      })
      .from(openingBalanceLines)
      .innerJoin(openingBalances, eq(openingBalances.id, openingBalanceLines.opening_balance_id))
      .where(
        and(
          eq(openingBalanceLines.branch_id, branchId),
          eq(openingBalanceLines.is_effective, true),
          inventoryItemIds ? inArray(openingBalanceLines.inventory_item_id, inventoryItemIds) : undefined
        )
      );
    return rows.map((r) => ({ ...r, quantity: Number(r.quantity), unitCost: Number(r.unitCost) }));
  }
}
