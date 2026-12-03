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
import { linkVariantRecipe } from "../helpers/menu";

describe("Orders - /orders (e2e ضد تطبيق حقيقي كامل، بيغطي استهلاك المخزون الحقيقي عن طريق الوصفة)", () => {
  let app: INestApplication;
  let adminToken: string;
  let branchId: string;
  let ingredientItemId: string;
  let variantWithRecipeId: string;
  let variantWithoutRecipeId: string;
  let menuItemId: string;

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
    const { StockMovementRepository } = await import(
      "../../../src/contexts/inventory/infrastructure/persistence/stock-movement.repository"
    );
    const { InventoryItem } = await import("../../../src/contexts/inventory/domain/inventory-item.aggregate");
    const { StockMovement } = await import("../../../src/contexts/inventory/domain/stock-movement.aggregate");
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
      name: "أدمن-طلبات", email: "admin-orders@jest.test", passwordHash: await hasher.hash("12345678"), roles: ["admin"],
    });
    await userRepo.save(admin);
    const loginRes = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: "admin-orders@jest.test", password: "12345678" });
    adminToken = loginRes.body.token;

    const branchRepo = new BranchRepository(app.get<Database>(DATABASE));
    const branch = Branch.register({ name: "فرع طلبات-جست" });
    await branchRepo.save(branch);
    branchId = branch.id;

    const inventoryRepo = new InventoryItemRepository(app.get<Database>(DATABASE));
    const ingredient = InventoryItem.register({ name: "جبنة-طلبات-جست", unit: "كيلو", negativeStockPolicy: "STRICT" });
    await inventoryRepo.save(ingredient);
    ingredientItemId = ingredient.id;

    const movementRepo = new StockMovementRepository(app.get<Database>(DATABASE));
    await movementRepo.recordMovement(
      StockMovement.register({ inventoryItemId: ingredientItemId, branchId, movementType: "RECEIPT", quantityDelta: 10 }),
      { allowNegativeBalance: true }
    );

    const menuItemRepo = new MenuItemRepository(app.get<Database>(DATABASE));
    const item = MenuItem.register({ name: "بيتزا-طلبات-جست" });
    const variantWithRecipe = item.addVariant({ label: "وسط", price: 100, talabatPrice: 100 });
    const variantWithoutRecipe = item.addVariant({ label: "كبير", price: 150, talabatPrice: 150 });
    await menuItemRepo.save(item);
    menuItemId = item.id;
    variantWithRecipeId = variantWithRecipe.id;
    variantWithoutRecipeId = variantWithoutRecipe.id;

    const recipeRepo = new RecipeRepository(app.get<Database>(DATABASE));
    const recipe = Recipe.register({ recipeType: "sellable_variant", name: "وصفة-جست" });
    const version = recipe.createDraftVersion({});
    recipe.addIngredient(version.id, { ingredientItemId, quantity: 2 });
    recipe.activateVersion(version.id);
    await recipeRepo.save(recipe);
    await linkVariantRecipe(app.get<Database>(DATABASE), variantWithRecipeId, recipe.id);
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
    await db.delete(users).where(eq(users.email, "admin-orders@jest.test"));
    await app.close();
  });

  test("POST /orders بصنف له وصفة نشطة - بيستهلك المخزون تلقائيًا حسب الوصفة", async () => {
    const balanceBefore = await request(app.getHttpServer())
      .get(`/inventory/balances?branchId=${branchId}&inventoryItemId=${ingredientItemId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(balanceBefore.body.quantity).toBe(10);

    const res = await request(app.getHttpServer())
      .post("/orders")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ branchId, orderType: "takeaway", items: [{ variantId: variantWithRecipeId, quantity: 2 }] });
    expect(res.status).toBe(201);
    expect(res.body.total).toBe(200);
    expect(res.body.status).toBe("preparing");
    expect(res.body.kitchenStatus).toBe("PREPARING");

    const balanceAfter = await request(app.getHttpServer())
      .get(`/inventory/balances?branchId=${branchId}&inventoryItemId=${ingredientItemId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(balanceAfter.body.quantity).toBe(6);
  });

  test("POST /orders بصنف من غير وصفة - بيتسجّل عادي من غير أي استهلاك", async () => {
    const balanceBefore = (
      await request(app.getHttpServer())
        .get(`/inventory/balances?branchId=${branchId}&inventoryItemId=${ingredientItemId}`)
        .set("Authorization", `Bearer ${adminToken}`)
    ).body.quantity;

    const res = await request(app.getHttpServer())
      .post("/orders")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ branchId, orderType: "dinein", items: [{ variantId: variantWithoutRecipeId, quantity: 1 }] });
    expect(res.status).toBe(201);

    const balanceAfter = (
      await request(app.getHttpServer())
        .get(`/inventory/balances?branchId=${branchId}&inventoryItemId=${ingredientItemId}`)
        .set("Authorization", `Bearer ${adminToken}`)
    ).body.quantity;
    expect(balanceAfter).toBe(balanceBefore);
  });

  test("POST /orders بكمية هتخلي رصيد المكوّن سالب على صنف STRICT -> 409 ومفيش طلب اتسجّل", async () => {
    const res = await request(app.getHttpServer())
      .post("/orders")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ branchId, orderType: "takeaway", items: [{ variantId: variantWithRecipeId, quantity: 10 }] });
    expect(res.status).toBe(409);

    const orders = await request(app.getHttpServer())
      .get(`/orders?branchId=${branchId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(orders.body).toHaveLength(2);
  });

  test("PATCH /orders/:id/status بيحدّث الحالة، ومينفعش يتعدّل تاني بعد ما يتقفل", async () => {
    const created = await request(app.getHttpServer())
      .post("/orders")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ branchId, orderType: "dinein", items: [{ variantId: variantWithoutRecipeId, quantity: 1 }] });

    const updated = await request(app.getHttpServer())
      .patch(`/orders/${created.body.id}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "completed" });
    expect(updated.status).toBe(200);
    expect(updated.body.status).toBe("completed");

    const rejected = await request(app.getHttpServer())
      .patch(`/orders/${created.body.id}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "cancelled" });
    expect(rejected.status).toBe(400);
  });

  test("PATCH /orders/:id/kitchen-status بيتقدّم خطوة بخطوة بس، وبيرفض التخطي، وبيظهر في لوحة المطبخ لحد ما يبقى READY", async () => {
    const created = await request(app.getHttpServer())
      .post("/orders")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ branchId, orderType: "dinein", source: "callcenter", items: [{ variantId: variantWithoutRecipeId, quantity: 1 }] });
    const orderId = created.body.id;
    expect(created.body.kitchenStatus).toBe("NEW");

    const boardBefore = await request(app.getHttpServer())
      .get(`/orders/kitchen-board?branchId=${branchId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(boardBefore.body.some((o: { id: string }) => o.id === orderId)).toBe(true);

    const skip = await request(app.getHttpServer())
      .patch(`/orders/${orderId}/kitchen-status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ kitchenStatus: "READY" });
    expect(skip.status).toBe(400);

    const accepted = await request(app.getHttpServer())
      .patch(`/orders/${orderId}/kitchen-status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ kitchenStatus: "PREPARING" });
    expect(accepted.status).toBe(200);
    expect(accepted.body.kitchenStatus).toBe("PREPARING");
    expect(accepted.body.kitchenAcceptedAt).not.toBeNull();
  });

  test("POST /orders بنفس clientRequestId مرتين - وضع الكاشير الأوفلاين، بيرجّع نفس الطلب مرة واحدة بس", async () => {
    const clientRequestId = "22222222-2222-4222-a222-222222222222";
    const first = await request(app.getHttpServer())
      .post("/orders")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ branchId, orderType: "dinein", items: [{ variantId: variantWithoutRecipeId, quantity: 1 }], clientRequestId });
    expect(first.status).toBe(201);

    const retry = await request(app.getHttpServer())
      .post("/orders")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ branchId, orderType: "dinein", items: [{ variantId: variantWithoutRecipeId, quantity: 1 }], clientRequestId });
    expect(retry.status).toBe(201);
    expect(retry.body.id).toBe(first.body.id);

    const orders = await request(app.getHttpServer())
      .get(`/orders?branchId=${branchId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(orders.body.filter((o: { id: string }) => o.id === first.body.id)).toHaveLength(1);
  });

  test("POST /orders بحجم مش موجود -> 400 (validation)", async () => {
    const res = await request(app.getHttpServer())
      .post("/orders")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ branchId, orderType: "takeaway", items: [{ variantId: "00000000-0000-0000-0000-000000000000", quantity: 1 }] });
    expect(res.status).toBe(400);
  });

  test("POST /orders بصنف موقوف -> 400 ومفيش طلب اتسجّل", async () => {
    const ordersBefore = await request(app.getHttpServer())
      .get(`/orders?branchId=${branchId}`)
      .set("Authorization", `Bearer ${adminToken}`);

    const deactivated = await request(app.getHttpServer())
      .patch(`/catalog/items/${menuItemId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ isActive: false });
    expect(deactivated.status).toBe(200);

    const res = await request(app.getHttpServer())
      .post("/orders")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ branchId, orderType: "takeaway", items: [{ variantId: variantWithoutRecipeId, quantity: 1 }] });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("موقوف");

    const ordersAfter = await request(app.getHttpServer())
      .get(`/orders?branchId=${branchId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(ordersAfter.body).toHaveLength(ordersBefore.body.length);

    await request(app.getHttpServer())
      .patch(`/catalog/items/${menuItemId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ isActive: true });
  });
});
