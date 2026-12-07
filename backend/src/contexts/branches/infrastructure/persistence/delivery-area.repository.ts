import { Inject, Injectable } from "@nestjs/common";
import { asc, eq, sql } from "drizzle-orm";
import { DATABASE, type Database } from "../../../../shared/database/database.token";
import { DeliveryArea } from "../../domain/delivery-area.aggregate";
import type { DeliveryAreaRepositoryPort } from "../../domain/ports/delivery-area-repository.port";
import { deliveryAreas } from "./branches.tables";

@Injectable()
export class DeliveryAreaRepository implements DeliveryAreaRepositoryPort {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async save(area: DeliveryArea): Promise<void> {
    const values = { name: area.name, branch_id: area.branchId, delivery_fee: area.deliveryFee, is_active: area.isActive };
    await this.db
      .insert(deliveryAreas)
      .values({ id: area.id, ...values })
      .onConflictDoUpdate({ target: deliveryAreas.id, set: { ...values, updated_at: new Date() } });
  }

  async findById(id: string): Promise<DeliveryArea | null> {
    const [row] = await this.db.select().from(deliveryAreas).where(eq(deliveryAreas.id, id)).limit(1);
    return row ? toDomain(row) : null;
  }

  async findByName(name: string): Promise<DeliveryArea | null> {
    const [row] = await this.db
      .select()
      .from(deliveryAreas)
      .where(eq(sql`lower(btrim(${deliveryAreas.name}))`, name.trim().toLowerCase()))
      .limit(1);
    return row ? toDomain(row) : null;
  }

  async list(): Promise<DeliveryArea[]> {
    const rows = await this.db.select().from(deliveryAreas).orderBy(asc(deliveryAreas.name));
    return rows.map(toDomain);
  }
}

function toDomain(row: typeof deliveryAreas.$inferSelect): DeliveryArea {
  return DeliveryArea.reconstitute(row.id, {
    name: row.name,
    branchId: row.branch_id,
    deliveryFee: Number(row.delivery_fee),
    isActive: row.is_active,
  });
}
