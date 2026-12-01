import "reflect-metadata";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { AppModule } from "../../../src/app.module";
import { DATABASE } from "../../../src/shared/database/database.module";
import type { Database } from "../../../src/shared/database/database.token";
import { accounts, journalEntries, journalEntryLines } from "../../../src/contexts/accounting/infrastructure/persistence/accounting.tables";
import { branches } from "../../../src/contexts/branches/infrastructure/persistence/branches.tables";
import { rolePermissions, roles, userRoles, users } from "../../../src/contexts/identity-access/infrastructure/persistence/identity-access.tables";
import {
  branchStockBalances,
  inventoryItems,
  openingBalanceLines,
  openingBalances,
  stockMovements,
} from "../../../src/contexts/inventory/infrastructure/persistence/inventory.tables";
import { PERMISSION } from "../../../src/contexts/identity-access/domain/permission";
import { truncate } from "../helpers/db";

const PASSWORD = "12345678";
const CLERK_ROLE = "role_ob_clerk_test";
const BALANCE_DATE = "2026-11-30";

describe("Inventory opening balances (e2e)", () => {
  let app: INestApplication;
  let db: Database;
  let adminToken: string;
  let clerkToken: string;
  let branchId: string;
  let otherBranchId: string;
  let riceId: string;
  let oilId: string;
  let sugarId: string;
  let archivedId: string;
  const emails = ["admin-ob@jest.test", "clerk-ob@jest.test"];

  const http = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function login(email: string): Promise<string> {
    const res = await request(http()).post("/auth/login").send({ email, password: PASSWORD });
    return res.body.token as string;
  }

  async function balanceOf(itemId: string, branch = branchId): Promise<number> {
    const [row] = await db
      .select({ quantity: branchStockBalances.quantity })
      .from(branchStockBalances)
      .where(and(eq(branchStockBalances.branch_id, branch), eq(branchStockBalances.inventory_item_id, itemId)));
    return row ? Number(row.quantity) : 0;
  }

  async function journalsOf(openingBalanceId: string) {
    return db
      .select({ id: journalEntries.id, status: journalEntries.status, entryDate: journalEntries.entry_date })
      .from(journalEntries)
      .where(and(eq(journalEntries.source_type, "opening_balance"), eq(journalEntries.source_id, openingBalanceId)));
  }

  async function journalLines(journalId: string) {
    return db
      .select({ code: accounts.code, debit: journalEntryLines.debit, credit: journalEntryLines.credit })
      .from(journalEntryLines)
      .innerJoin(accounts, eq(accounts.id, journalEntryLines.account_id))
      .where(eq(journalEntryLines.journal_entry_id, journalId));
  }

  async function createDraft(token: string, lines: { inventoryItemId: string; quantity: number; unitCost: number }[], branch = branchId) {
    return request(http()).post("/inventory/opening-balances").set(as(token)).send({ branchId: branch, balanceDate: BALANCE_DATE, lines });
  }

  beforeAll(async () => {
    process.env.ACCOUNTING_ENFORCEMENT = "strict";
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    db = app.get<Database>(DATABASE);

    const { UserRepository } = await import("../../../src/contexts/identity-access/infrastructure/persistence/user.repository");
    const { User } = await import("../../../src/contexts/identity-access/domain/user.aggregate");
    const { BcryptPasswordHasher } = await import("../../../src/contexts/identity-access/infrastructure/security/bcrypt-password-hasher");
    const { BranchRepository } = await import("../../../src/contexts/branches/infrastructure/persistence/branch.repository");
    const { Branch } = await import("../../../src/contexts/branches/domain/branch.aggregate");
    const { InventoryItemRepository } = await import("../../../src/contexts/inventory/infrastructure/persistence/inventory-item.repository");
    const { InventoryItem } = await import("../../../src/contexts/inventory/domain/inventory-item.aggregate");

    const branchRepo = new BranchRepository(db);
    const branch = Branch.register({ name: "مخزن رئيسي ob-جست" });
    const other = Branch.register({ name: "فرع تاني ob-جست" });
    await branchRepo.save(branch);
    await branchRepo.save(other);
    branchId = branch.id;
    otherBranchId = other.id;

    await db.insert(roles).values({ key: CLERK_ROLE, label: "أمين مخزن ob-جست", scope: "branch", full_access: false, sort_order: 990 });
    await db.insert(rolePermissions).values({ role: CLERK_ROLE, permission_key: PERMISSION.INVENTORY_OPENING_BALANCE });

    const userRepo = new UserRepository(db);
    const hash = await new BcryptPasswordHasher().hash(PASSWORD);
    await userRepo.save(User.register({ name: "أدمن ob", email: emails[0], passwordHash: hash, roles: ["admin"] }));
    await userRepo.save(User.register({ name: "أمين مخزن ob", email: emails[1], passwordHash: hash, roles: [CLERK_ROLE], branchId }));
    adminToken = await login(emails[0]);
    clerkToken = await login(emails[1]);

    const itemRepo = new InventoryItemRepository(db);
    const rice = InventoryItem.register({ name: "أرز ob-جست", unit: "كيلو", unitCost: 20 });
    const oil = InventoryItem.register({ name: "زيت ob-جست", unit: "لتر" });
    const sugar = InventoryItem.register({ name: "سكر ob-جست", unit: "كيلو", unitCost: 15 });
    const archived = InventoryItem.register({ name: "صنف قديم ob-جست", unit: "كيلو" });
    archived.archive();
    for (const item of [rice, oil, sugar, archived]) await itemRepo.save(item);
    riceId = rice.id;
    oilId = oil.id;
    sugarId = sugar.id;
    archivedId = archived.id;

    await db.insert(accounts).values({ code: "1400", name: "المخزون", account_type: "ASSET", is_system_account: true }).onConflictDoNothing();
    await db.insert(accounts).values({ code: "3300", name: "أرصدة افتتاحية", account_type: "EQUITY", is_system_account: true }).onConflictDoNothing();
  });

  afterAll(async () => {
    process.env.ACCOUNTING_ENFORCEMENT = "deferred";
    await truncate(db, journalEntryLines, journalEntries);
    await db.delete(openingBalances).where(inArray(openingBalances.branch_id, [branchId, otherBranchId]));
    await db.delete(stockMovements).where(inArray(stockMovements.branch_id, [branchId, otherBranchId]));
    await db.delete(branchStockBalances).where(inArray(branchStockBalances.branch_id, [branchId, otherBranchId]));
    await db.delete(inventoryItems).where(inArray(inventoryItems.id, [riceId, oilId, sugarId, archivedId]));
    await db.delete(accounts).where(eq(accounts.code, "1400"));
    const userIds = (await db.select({ id: users.id }).from(users).where(inArray(users.email, emails))).map((u) => u.id);
    if (userIds.length) await db.delete(userRoles).where(inArray(userRoles.user_id, userIds));
    await db.delete(users).where(inArray(users.email, emails));
    await db.delete(rolePermissions).where(eq(rolePermissions.role, CLERK_ROLE));
    await db.delete(roles).where(eq(roles.key, CLERK_ROLE));
    await db.delete(branches).where(inArray(branches.id, [branchId, otherBranchId]));
    await app.close();
  });

  describe("draft validation", () => {
    test("rejects the same item twice, an archived item, an unknown item and a negative quantity", async () => {
      const duplicate = await createDraft(adminToken, [
        { inventoryItemId: riceId, quantity: 1, unitCost: 1 },
        { inventoryItemId: riceId, quantity: 2, unitCost: 1 },
      ]);
      expect(duplicate.status).toBe(400);

      const archived = await createDraft(adminToken, [{ inventoryItemId: archivedId, quantity: 1, unitCost: 1 }]);
      expect(archived.status).toBe(400);
      expect(archived.body.error).toContain("متشال");

      const unknown = await createDraft(adminToken, [{ inventoryItemId: "00000000-0000-4000-8000-000000000000", quantity: 1, unitCost: 1 }]);
      expect(unknown.status).toBe(404);

      const negative = await createDraft(adminToken, [{ inventoryItemId: riceId, quantity: -1, unitCost: 1 }]);
      expect(negative.status).toBe(400);

      const empty = await createDraft(adminToken, []);
      expect(empty.status).toBe(400);
    });

    test("a branch-bound user can not create a draft for another branch", async () => {
      const res = await createDraft(clerkToken, [{ inventoryItemId: riceId, quantity: 1, unitCost: 1 }], otherBranchId);
      expect(res.status).toBe(403);
    });
  });

  describe("draft → posted → reversed", () => {
    let documentId: string;

    test("saves a draft without touching stock, then revises it", async () => {
      const created = await createDraft(clerkToken, [{ inventoryItemId: riceId, quantity: 5, unitCost: 1 }]);
      expect(created.status).toBe(201);
      expect(created.body.status).toBe("DRAFT");
      documentId = created.body.id;
      expect(await balanceOf(riceId)).toBe(0);

      const revised = await request(http())
        .put(`/inventory/opening-balances/${documentId}`)
        .set(as(clerkToken))
        .send({
          balanceDate: BALANCE_DATE,
          notes: "جرد افتتاحي",
          lines: [
            { inventoryItemId: riceId, quantity: 50, unitCost: 22 },
            { inventoryItemId: oilId, quantity: 12.5, unitCost: 80 },
            { inventoryItemId: sugarId, quantity: 0, unitCost: 15 },
          ],
        });
      expect(revised.status).toBe(200);
      expect(revised.body.totalValue).toBe(2100);
      expect(revised.body.lines).toHaveLength(3);

      const listed = await request(http()).get(`/inventory/opening-balances?branchId=${branchId}&status=DRAFT`).set(as(clerkToken));
      expect(listed.status).toBe(200);
      expect(listed.body.find((d: { id: string }) => d.id === documentId)).toMatchObject({ lineCount: 3, totalValue: 2100 });
    });

    test("posting writes OPENING_BALANCE movements, sets the item cost and posts Dr 1400 / Cr 3300 on the balance date", async () => {
      const res = await request(http()).post(`/inventory/opening-balances/${documentId}/post`).set(as(clerkToken));
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("POSTED");

      expect(await balanceOf(riceId)).toBe(50);
      expect(await balanceOf(oilId)).toBe(12.5);
      expect(await balanceOf(sugarId)).toBe(0);

      const movements = await db
        .select()
        .from(stockMovements)
        .where(and(eq(stockMovements.reference_type, "opening_balance"), eq(stockMovements.reference_id, documentId)));
      expect(movements).toHaveLength(2);
      expect(movements.every((m) => m.movement_type === "OPENING_BALANCE")).toBe(true);
      const riceMovement = movements.find((m) => m.inventory_item_id === riceId)!;
      expect(Number(riceMovement.unit_cost)).toBe(22);
      expect(Number(riceMovement.total_cost)).toBe(1100);

      const [rice] = await db.select({ unitCost: inventoryItems.unit_cost }).from(inventoryItems).where(eq(inventoryItems.id, riceId));
      const [oil] = await db.select({ unitCost: inventoryItems.unit_cost }).from(inventoryItems).where(eq(inventoryItems.id, oilId));
      const [sugar] = await db.select({ unitCost: inventoryItems.unit_cost }).from(inventoryItems).where(eq(inventoryItems.id, sugarId));
      expect(Number(rice.unitCost)).toBe(22);
      expect(Number(oil.unitCost)).toBe(80);
      expect(Number(sugar.unitCost)).toBe(15);

      const [journal] = await journalsOf(documentId);
      expect(journal.status).toBe("POSTED");
      expect(journal.entryDate.toISOString().slice(0, 10)).toBe(BALANCE_DATE);
      const lines = await journalLines(journal.id);
      expect(lines.map((l) => ({ code: l.code, debit: Number(l.debit), credit: Number(l.credit) })).sort((a, b) => a.code.localeCompare(b.code))).toEqual([
        { code: "1400", debit: 2100, credit: 0 },
        { code: "3300", debit: 0, credit: 2100 },
      ]);
    });

    test("a posted document can not be edited, deleted or posted again", async () => {
      const revise = await request(http())
        .put(`/inventory/opening-balances/${documentId}`)
        .set(as(clerkToken))
        .send({ balanceDate: BALANCE_DATE, lines: [{ inventoryItemId: riceId, quantity: 1, unitCost: 1 }] });
      expect(revise.status).toBe(409);
      const remove = await request(http()).delete(`/inventory/opening-balances/${documentId}`).set(as(clerkToken));
      expect(remove.status).toBe(409);
      const again = await request(http()).post(`/inventory/opening-balances/${documentId}/post`).set(as(clerkToken));
      expect(again.status).toBe(409);
    });

    test("the stock balance and valuation reports reflect the opening balance", async () => {
      const valuation = await request(http()).get(`/reports/inventory-valuation?branchId=${branchId}`).set(as(adminToken));
      expect(valuation.status).toBe(200);
      expect(valuation.body.totalValue).toBe(2100);
      const riceRow = valuation.body.items.find((i: { inventoryItemId: string }) => i.inventoryItemId === riceId);
      expect(riceRow).toMatchObject({ quantity: 50, unitCost: 22, value: 1100 });

      const stock = await request(http()).get(`/inventory/branch-stock?branchId=${branchId}`).set(as(adminToken));
      expect(stock.status).toBe(200);
      const riceStock = stock.body.find((r: { inventoryItemId: string }) => r.inventoryItemId === riceId);
      expect(Number(riceStock.quantity)).toBe(50);
    });

    test("an item can have only one posted opening balance per location", async () => {
      const posted = await request(http()).get(`/inventory/opening-balances/posted-items?branchId=${branchId}`).set(as(clerkToken));
      expect(posted.status).toBe(200);
      expect(posted.body.map((p: { inventoryItemId: string }) => p.inventoryItemId).sort()).toEqual([riceId, oilId, sugarId].sort());

      const second = await createDraft(clerkToken, [{ inventoryItemId: riceId, quantity: 10, unitCost: 22 }]);
      expect(second.status).toBe(201);
      const rejected = await request(http()).post(`/inventory/opening-balances/${second.body.id}/post`).set(as(clerkToken));
      expect(rejected.status).toBe(409);
      expect(rejected.body.error).toContain("أرز ob-جست");
      expect(await balanceOf(riceId)).toBe(50);

      const deleted = await request(http()).delete(`/inventory/opening-balances/${second.body.id}`).set(as(clerkToken));
      expect(deleted.status).toBe(204);

      const otherLocation = await createDraft(adminToken, [{ inventoryItemId: riceId, quantity: 7, unitCost: 21 }], otherBranchId);
      const postedElsewhere = await request(http()).post(`/inventory/opening-balances/${otherLocation.body.id}/post`).set(as(adminToken));
      expect(postedElsewhere.status).toBe(200);
      expect(await balanceOf(riceId, otherBranchId)).toBe(7);
    });

    test("the database refuses a second effective line for the same item and location", async () => {
      const [line] = await db.select().from(openingBalanceLines).where(and(eq(openingBalanceLines.opening_balance_id, documentId), eq(openingBalanceLines.inventory_item_id, riceId)));
      const [doc] = await db.select().from(openingBalances).where(eq(openingBalances.id, documentId));
      const cloneId = "11111111-1111-4111-8111-111111111111";
      await db.insert(openingBalances).values({ ...doc, id: cloneId, status: "DRAFT" });
      await expect(
        db.insert(openingBalanceLines).values({ ...line, id: "22222222-2222-4222-8222-222222222222", opening_balance_id: cloneId, movement_id: null })
      ).rejects.toThrow();
      await db.delete(openingBalances).where(eq(openingBalances.id, cloneId));
    });

    test("reversal needs its own permission and a reason", async () => {
      const denied = await request(http()).post(`/inventory/opening-balances/${documentId}/reverse`).set(as(clerkToken)).send({ reason: "كمية غلط" });
      expect(denied.status).toBe(403);
      const noReason = await request(http()).post(`/inventory/opening-balances/${documentId}/reverse`).set(as(adminToken)).send({});
      expect(noReason.status).toBe(400);
    });

    test("reversing restores the stock, reverses the journal and frees the items for a new opening balance", async () => {
      const res = await request(http()).post(`/inventory/opening-balances/${documentId}/reverse`).set(as(adminToken)).send({ reason: "كمية الأرز غلط" });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("REVERSED");
      expect(res.body.reversalReason).toBe("كمية الأرز غلط");

      expect(await balanceOf(riceId)).toBe(0);
      expect(await balanceOf(oilId)).toBe(0);

      const [original] = await journalsOf(documentId);
      expect(original.status).toBe("REVERSED");
      const mirror = await db
        .select({ id: journalEntries.id, status: journalEntries.status })
        .from(journalEntries)
        .where(and(eq(journalEntries.source_type, "reversal"), eq(journalEntries.source_id, original.id)));
      expect(mirror).toHaveLength(1);
      const mirrorLines = await journalLines(mirror[0].id);
      expect(Number(mirrorLines.find((l) => l.code === "1400")!.credit)).toBe(2100);

      const again = await request(http()).post(`/inventory/opening-balances/${documentId}/reverse`).set(as(adminToken)).send({ reason: "تاني" });
      expect(again.status).toBe(409);

      const corrected = await createDraft(clerkToken, [{ inventoryItemId: riceId, quantity: 45, unitCost: 22 }]);
      const posted = await request(http()).post(`/inventory/opening-balances/${corrected.body.id}/post`).set(as(clerkToken));
      expect(posted.status).toBe(200);
      expect(await balanceOf(riceId)).toBe(45);

      const valuation = await request(http()).get(`/reports/inventory-valuation?branchId=${branchId}`).set(as(adminToken));
      expect(valuation.body.totalValue).toBe(990);
    });
  });

  describe("import", () => {
    test("downloads a template listing every active item", async () => {
      const res = await request(http()).get("/inventory/opening-balances/import-template?format=csv").set(as(clerkToken)).buffer(true);
      expect(res.status).toBe(200);
      expect(res.headers["content-disposition"]).toContain("opening-balance-template.csv");
      const text = res.text ?? res.body.toString();
      expect(text).toContain("كود الصنف");
      expect(text).toContain("سكر ob-جست");
      expect(text).toContain(sugarId);
      expect(text).not.toContain("صنف قديم ob-جست");
    });

    test("previews matched rows by code or name and lists the unmatched ones without writing anything", async () => {
      const csv = [
        "كود الصنف,اسم الصنف,الوحدة,الكمية,تكلفة الوحدة",
        `${sugarId},,كيلو,30,16`,
        ",سكر ob-جست,كيلو,5,16",
        ",طحينه مش موجوده,كيلو,4,10",
        ",أرز ob-جست,كيلو,10,22",
        ",زيت ob-جست,لتر,,",
        ",,كيلو,3,3",
      ].join("\n");
      const res = await request(http())
        .post(`/inventory/opening-balances/import-preview?branchId=${otherBranchId}`)
        .set(as(adminToken))
        .attach("file", Buffer.from(csv, "utf8"), "opening.csv");
      expect(res.status).toBe(200);
      expect(res.body.totalRows).toBe(6);
      expect(res.body.skippedRows).toBe(1);
      expect(res.body.lines).toEqual([
        expect.objectContaining({ row: 2, inventoryItemId: sugarId, quantity: 30, unitCost: 16, totalValue: 480, matchedBy: "code" }),
      ]);
      expect(res.body.unmatched.map((u: { row: number; reason: string }) => [u.row, u.reason])).toEqual([
        [3, expect.stringContaining("متكرر")],
        [4, expect.stringContaining("مش موجود")],
        [5, expect.stringContaining("مترحّل")],
        [7, expect.stringContaining("مفيش كود ولا اسم")],
      ]);
      const written = await db.select({ id: openingBalances.id }).from(openingBalances).where(eq(openingBalances.branch_id, otherBranchId));
      expect(written).toHaveLength(1);
    });

    test("rejects a file with an unknown column", async () => {
      const res = await request(http())
        .post(`/inventory/opening-balances/import-preview?branchId=${branchId}`)
        .set(as(clerkToken))
        .attach("file", Buffer.from("اسم الصنف,الرصيد\nأرز,1", "utf8"), "bad.csv");
      expect(res.status).toBe(400);
      expect(res.body.error).toContain("الرصيد");
    });
  });

  describe("journal coverage when accounting is deferred", () => {
    test("a posting without the 3300 account shows up as a gap and is repaired once the account exists", async () => {
      process.env.ACCOUNTING_ENFORCEMENT = "deferred";
      await db.update(accounts).set({ code: "3300-off" }).where(eq(accounts.code, "3300"));
      try {
        const draft = await createDraft(adminToken, [{ inventoryItemId: oilId, quantity: 2, unitCost: 75 }], otherBranchId);
        const posted = await request(http()).post(`/inventory/opening-balances/${draft.body.id}/post`).set(as(adminToken));
        expect(posted.status).toBe(200);
        expect(await journalsOf(draft.body.id)).toHaveLength(0);

        const coverage = await request(http()).get(`/accounting/reports/journal-coverage?kinds=opening_balance`).set(as(adminToken));
        expect(coverage.status).toBe(200);
        expect(coverage.body.gaps).toEqual([expect.objectContaining({ kind: "opening_balance", sourceId: draft.body.id, amount: 150 })]);

        await db.update(accounts).set({ code: "3300" }).where(eq(accounts.code, "3300-off"));
        const repaired = await request(http()).post("/accounting/repair/journals").set(as(adminToken)).send({ kinds: ["opening_balance"] });
        expect(repaired.status).toBe(201);
        expect(repaired.body.posted).toBe(1);
        const [journal] = await journalsOf(draft.body.id);
        expect(journal.entryDate.toISOString().slice(0, 10)).toBe(BALANCE_DATE);
      } finally {
        await db.update(accounts).set({ code: "3300" }).where(eq(accounts.code, "3300-off"));
        process.env.ACCOUNTING_ENFORCEMENT = "strict";
      }
    });

    test("strict mode refuses to post without the 3300 account and leaves the stock untouched", async () => {
      await db.update(accounts).set({ code: "3300-off" }).where(eq(accounts.code, "3300"));
      try {
        const draft = await createDraft(adminToken, [{ inventoryItemId: sugarId, quantity: 4, unitCost: 15 }], otherBranchId);
        const posted = await request(http()).post(`/inventory/opening-balances/${draft.body.id}/post`).set(as(adminToken));
        expect(posted.status).toBe(503);
        expect(await balanceOf(sugarId, otherBranchId)).toBe(0);
        const [doc] = await db.select({ status: openingBalances.status }).from(openingBalances).where(eq(openingBalances.id, draft.body.id));
        expect(doc.status).toBe("DRAFT");
      } finally {
        await db.update(accounts).set({ code: "3300" }).where(eq(accounts.code, "3300-off"));
      }
    });
  });
});
