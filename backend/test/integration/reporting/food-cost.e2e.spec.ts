import "reflect-metadata";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../../../src/app.module";
import { DATABASE } from "../../../src/shared/database/database.module";
import type { Database } from "../../../src/shared/database/database.token";
import { eq } from "drizzle-orm";
import { branches } from "../../../src/contexts/branches/infrastructure/persistence/branches.tables";
import { menuItemVariants, menuItems, recipeIngredients, recipeVersions, recipes } from "../../../src/contexts/catalog/infrastructure/persistence/catalog.tables";
import { users } from "../../../src/contexts/identity-access/infrastructure/persistence/identity-access.tables";
import { branchStockBalances, inventoryItems, stockMovements } from "../../../src/contexts/inventory/infrastructure/persistence/inventory.tables";
import { orderItems, orders } from "../../../src/contexts/orders/infrastructure/persistence/orders.tables";
import { printJobs } from "../../../src/contexts/printing/infrastructure/persistence/printing.tables";
import { businessDateString } from "../../../src/shared/time/business-date";
import { linkVariantRecipe } from "../helpers/menu";

describe("Reporting - GET /reports/food-cost (e2e ضد تطبيق حقيقي كامل)", () => {
  let app: INestApplication;
  let adminToken: string;
  let branchId: string;
  let ingredientItemId: string;
  let variantId: string;
  let orderIdToCancel: string;
  const today = businessDateString();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    const { UserRepository } = await import(
      "../../../src/contexts/identity-access/infrastructure/persistence/user.repository"
    );
    const { User } = await import("../../../src/contexts/identity-access/domain/user.aggregate");
    const { BcryptPasswordHasher } = await import(
      "../../../src/contexts/identity-access/infrastructure/security/bcrypt-password-hasher"
    );
    const { BranchRepository } = await import(
      "../../../src/contexts/branches/infrastructure/persistence/branch.repository"
    );
    const { Branch } = await import("../../../src/contexts/branches/domain/branch.aggregate");
    const { InventoryItemRepository } = await import(
      "../../../src/contexts/inventory/infrastructure/persistence/inventory-item.repository"
    );
    const { InventoryItem } = await import("../../../src/contexts/inventory/domain/inventory-item.aggregate");
    const { MenuItemRepository } = await import(
      "../../../src/contexts/catalog/infrastructure/persistence/menu-item.repository"
    );
    const { RecipeRepository } = await import(
      "../../../src/contexts/catalog/infrastructure/persistence/recipe.repository"
    );
    const { MenuItem } = await import("../../../src/contexts/catalog/domain/menu-item.aggregate");
    const { Recipe } = await import("../../../src/contexts/catalog/domain/recipe.aggregate");

    const userRepo = new UserRepository(app.get<Database>(DATABASE));
    const hasher = new BcryptPasswordHasher();
    const admin = User.register({
      name: "أدمن-تكلفة-طعام-جست", email: "admin-foodcost@jest.test", passwordHash: await hasher.hash("12345678"), roles: ["admin"],
    });
    await userRepo.save(admin);
    const loginRes = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: "admin-foodcost@jest.test", password: "12345678" });
    adminToken = loginRes.body.token;

    const branchRepo = new BranchRepository(app.get<Database>(DATABASE));
    const branch = Branch.register({ name: "فرع تكلفة-طعام-جست" });
    await branchRepo.save(branch);
    branchId = branch.id;

    const inventoryRepo = new InventoryItemRepository(app.get<Database>(DATABASE));
    const ingredient = InventoryItem.register({
      name: "دقيق-تكلفة-طعام-جست", unit: "كيلو", negativeStockPolicy: "STRICT", unitCost: 10,
    });
    await inventoryRepo.save(ingredient);
    ingredientItemId = ingredient.id;

    await request(app.getHttpServer())
      .post("/inventory/movements")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ inventoryItemId: ingredientItemId, branchId, movementType: "RECEIPT", quantityDelta: 100 });

    const menuItemRepo = new MenuItemRepository(app.get<Database>(DATABASE));
    const item = MenuItem.register({ name: "عيش-تكلفة-طعام-جست" });
    const variant = item.addVariant({ label: "رغيف", price: 20, talabatPrice: 20 });
    await menuItemRepo.save(item);
    variantId = variant.id;

    const recipeRepo = new RecipeRepository(app.get<Database>(DATABASE));
    const recipe = Recipe.register({ recipeType: "sellable_variant", name: "وصفة-جست" });
    const version = recipe.createDraftVersion({});
    recipe.addIngredient(version.id, { ingredientItemId, quantity: 2 });
    recipe.activateVersion(version.id);
    await recipeRepo.save(recipe);
    await linkVariantRecipe(app.get<Database>(DATABASE), variantId, recipe.id);

    await request(app.getHttpServer())
      .post("/orders")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ branchId, orderType: "takeaway", items: [{ variantId, quantity: 1 }] });

    const toCancel = await request(app.getHttpServer())
      .post("/orders")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ branchId, orderType: "takeaway", items: [{ variantId, quantity: 1 }] });
    orderIdToCancel = toCancel.body.id;
    await request(app.getHttpServer())
      .patch(`/orders/${orderIdToCancel}/cancel`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ reason: "العميل لغى الطلب" });
  });

  afterAll(async () => {
    const db = app.get<Database>(DATABASE);
    await db.delete(printJobs);
    await db.delete(orderItems);
    await db.delete(orders);
    await db.delete(recipeIngredients);
    await db.delete(recipeVersions);
    await db.delete(recipes);
    await db.delete(menuItemVariants);
    await db.delete(menuItems);
    await db.delete(stockMovements).where(eq(stockMovements.branch_id, branchId));
    await db.delete(branchStockBalances).where(eq(branchStockBalances.branch_id, branchId));
    await db.delete(inventoryItems).where(eq(inventoryItems.id, ingredientItemId));
    await db.delete(branches).where(eq(branches.id, branchId));
    await db.delete(users).where(eq(users.email, "admin-foodcost@jest.test"));
    await app.close();
  });

  test("النظري = استهلاك أول أوردر بس (20)، الفعلي = نفس القيمة لأن إلغاء الأوردر الثاني عكس استهلاكه بالكامل", async () => {
    const res = await request(app.getHttpServer())
      .get(`/reports/food-cost?branchId=${branchId}&from=${today}&to=${today}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.totals.theoreticalCost).toBe(40);
    expect(res.body.totals.actualUsageCost).toBe(20);
    expect(res.body.totals.variance).toBe(-20);
    const item = res.body.byItem.find((i: { inventoryItemId: string }) => i.inventoryItemId === ingredientItemId);
    expect(item).toMatchObject({ theoreticalCost: 40, actualUsageCost: 20, variance: -20 });
  });

  test("GET /reports/food-cost/by-branch - الفرع ده ظاهر بنفس أرقام النظري", async () => {
    const res = await request(app.getHttpServer())
      .get(`/reports/food-cost/by-branch?from=${today}&to=${today}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const branch = res.body.branches.find((b: { branchId: string }) => b.branchId === branchId);
    expect(branch).toMatchObject({ theoreticalCost: 40, actualUsageCost: 20 });
  });

  test("من غير توكن -> 401", async () => {
    const res = await request(app.getHttpServer()).get("/reports/food-cost");
    expect(res.status).toBe(401);
  });
});
