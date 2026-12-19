import { Inject, Injectable } from "@nestjs/common";
import { Order, type OrderAddonInput, type OrderLineInput, type OrderSource, type WithoutIngredient } from "../../domain/order.aggregate";
import { ORDER_REPOSITORY, type OrderRepositoryPort } from "../../domain/ports/order-repository.port";
import {
  VariantNotFoundForOrderError,
  InsufficientStockForOrderError,
  AddonNotFoundForOrderError,
  AddonOrderedAloneError,
  WithoutIngredientNotInRecipeError,
  MenuItemInactiveForOrderError,
  ComboNotFoundForOrderError,
  CustomerNotFoundForOrderError,
  DeliveryAddressRequiredError,
  TalabatPriceMissingForOrderError,
  InvalidOrderItemError,
  DeliveryAreaNotFoundForOrderError,
  OrderNotFoundError,
  OrderAlreadyInKitchenError,
} from "../../domain/errors";
import { DELIVERY_AREA_REPOSITORY, type DeliveryAreaRepositoryPort } from "../../../branches/domain/ports/delivery-area-repository.port";
import { CUSTOMER_REPOSITORY, type CustomerRepositoryPort } from "../../../customers/domain/ports/customer-repository.port";
import { MENU_ITEM_REPOSITORY, type MenuItemRepositoryPort } from "../../../catalog/domain/ports/menu-item-repository.port";
import { RECIPE_REPOSITORY, type RecipeRepositoryPort } from "../../../catalog/domain/ports/recipe-repository.port";
import { COMBO_REPOSITORY, type ComboRepositoryPort } from "../../../catalog/domain/ports/combo-repository.port";
import {
  INVENTORY_ITEM_REPOSITORY,
  type InventoryItemRepositoryPort,
} from "../../../inventory/domain/ports/inventory-item-repository.port";
import {
  STOCK_MOVEMENT_REPOSITORY,
  type StockMovementRepositoryPort,
} from "../../../inventory/domain/ports/stock-movement-repository.port";
import { StockMovement } from "../../../inventory/domain/stock-movement.aggregate";
import { EventBusService } from "../../../../shared/events/event-bus.service";
import { OrderRegisteredEvent } from "../../domain/events/order-registered.event";
import { TransactionService } from "../../../../shared/database/transaction-context";
import { InsufficientStockError } from "../../../inventory/domain/errors";
import { CancelOrderHandler } from "./cancel-order.handler";

export interface RegisterOrderCommand {
  branchId: string;
  orderType: string;
  tableNumber?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  addressDetails?: string | null;
  customerId?: string | null;
  customerAddressId?: string | null;
  items: {
    variantId?: string;
    comboId?: string;
    quantity: number;
    addons?: { variantId: string; quantity: number }[];
    withoutIngredientIds?: string[];
  }[];
  discount?: number;
  createdBy?: string | null;
  stockApproved?: boolean;
  paymentMethodId?: string | null;
  clientRequestId?: string | null;
  source?: OrderSource;
  customerNotes?: string | null;
  deliveryAreaId?: string | null;
  deliveryFee?: number;
  expectedDeliveryAt?: Date | null;
  replacesOrderId?: string | null;
}

export const ORDER_EDIT_CANCELLATION_REASON = "تعديل أوردر";

@Injectable()
export class RegisterOrderHandler {
  constructor(
    @Inject(ORDER_REPOSITORY) private readonly orders: OrderRepositoryPort,
    @Inject(MENU_ITEM_REPOSITORY) private readonly menuItems: MenuItemRepositoryPort,
    @Inject(RECIPE_REPOSITORY) private readonly recipes: RecipeRepositoryPort,
    @Inject(COMBO_REPOSITORY) private readonly combos: ComboRepositoryPort,
    @Inject(INVENTORY_ITEM_REPOSITORY) private readonly inventoryItems: InventoryItemRepositoryPort,
    @Inject(STOCK_MOVEMENT_REPOSITORY) private readonly movements: StockMovementRepositoryPort,
    @Inject(CUSTOMER_REPOSITORY) private readonly customers: CustomerRepositoryPort,
    @Inject(DELIVERY_AREA_REPOSITORY) private readonly deliveryAreas: DeliveryAreaRepositoryPort,
    private readonly eventBus: EventBusService,
    private readonly tx: TransactionService,
    private readonly cancelOrder: CancelOrderHandler
  ) {}

  async execute(command: RegisterOrderCommand): Promise<Order> {
    return this.tx.run(() => this.executeInTransaction(command));
  }

  private async executeInTransaction(command: RegisterOrderCommand): Promise<Order> {
    if (command.clientRequestId) {
      await this.tx.advisoryLock(`order-client-request:${command.clientRequestId}`);
      const existing = await this.orders.findByClientRequestId(command.clientRequestId);
      if (existing) return existing;
    }

    // تعديل أوردر = إلغاء القديم (مسار الإلغاء العادي: مخزون + قيد عكسي) وتسجيل الجديد بنفس الرقم. لو التسجيل
    // الجديد وقع (مخزون/صنف موقوف) الـ transaction كلها بترجع والقديم بيفضل زي ما هو.
    let carriedOrderNumber: number | null = null;
    let carriedDeliveryFee: number | undefined;
    if (command.replacesOrderId) {
      const replaced = await this.orders.findById(command.replacesOrderId);
      if (!replaced || replaced.branchId !== command.branchId) throw new OrderNotFoundError();
      // التعديل مسموح بس قبل ما المطبخ يخلّص الأوردر (جاهز)، والمعدّل بيظهر بالأحمر علشان القديم ميتحضّرش مرتين
      if (replaced.status === "preparing" && replaced.kitchenStatus === "READY") throw new OrderAlreadyInKitchenError();
      carriedOrderNumber = replaced.orderNumber;
      // التعديل بيحافظ على رسوم التوصيل اللي اتحسبت للأوردر الأصلي (من غير ما يحتاج صلاحية تعديل الرسوم)
      if (replaced.orderType === "delivery") carriedDeliveryFee = replaced.deliveryFee;
      // الأوردر المعدّل بيفضل من نفس المصدر (كول سنتر/موقع/طلبات) حتى لو الكاشير هو اللي عدّله
      if (!command.source) command = { ...command, source: replaced.source };
      await this.cancelOrder.execute({ orderId: replaced.id, reason: ORDER_EDIT_CANCELLATION_REASON, cancelledBy: command.createdBy ?? null });
    }

    const resolvedItems: OrderLineInput[] = [];
    const comboLineComponents = new Map<string, { variantId: string; quantity: number }[]>();
    for (const item of command.items) {
      if (item.comboId) {
        if (command.source === "talabat") throw new TalabatPriceMissingForOrderError();
        const combo = await this.combos.findById(item.comboId);
        if (!combo || !combo.isActive || (combo.onlineOnly && command.source !== "website")) throw new ComboNotFoundForOrderError();
        if ((item.addons?.length ?? 0) > 0 || (item.withoutIngredientIds?.length ?? 0) > 0) throw new InvalidOrderItemError();

        resolvedItems.push({ comboId: combo.id, quantity: item.quantity, unitPrice: combo.price });
        comboLineComponents.set(combo.id, combo.components);
        continue;
      }

      if (!item.variantId) throw new VariantNotFoundForOrderError();
      const menuItem = await this.menuItems.findByVariantId(item.variantId);
      const variant = menuItem?.variants.find((v) => v.id === item.variantId);
      if (!menuItem || !variant) throw new VariantNotFoundForOrderError();
      if (menuItem.isAddon) throw new AddonOrderedAloneError();
      if (!menuItem.isActive) throw new MenuItemInactiveForOrderError(menuItem.name);

      const addons: OrderAddonInput[] = [];
      for (const addon of item.addons ?? []) {
        const addonItem = await this.menuItems.findByVariantId(addon.variantId);
        const addonVariant = addonItem?.variants.find((v) => v.id === addon.variantId);
        if (!addonItem || !addonVariant || !addonItem.isAddon || !addonItem.isActive) throw new AddonNotFoundForOrderError();
        addons.push({
          menuItemId: addonItem.id,
          variantId: addonVariant.id,
          quantity: addon.quantity * item.quantity,
          unitPrice: this.priceFor(addonVariant, command.source),
        });
      }

      resolvedItems.push({
        menuItemId: menuItem.id,
        variantId: item.variantId,
        quantity: item.quantity,
        unitPrice: this.priceFor(variant, command.source),
        addons,
        withoutIngredients: await this.withoutIngredientsOf(item.variantId, item.withoutIngredientIds ?? []),
      });
    }

    const variantConsumptions: { variantId: string; quantity: number; excludedIngredientIds?: string[] }[] = [];
    for (const item of resolvedItems) {
      if (item.comboId) {
        for (const component of comboLineComponents.get(item.comboId) ?? []) {
          variantConsumptions.push({ variantId: component.variantId, quantity: component.quantity * item.quantity });
        }
        continue;
      }
      if (item.variantId) {
        variantConsumptions.push({
          variantId: item.variantId,
          quantity: item.quantity,
          excludedIngredientIds: (item.withoutIngredients ?? []).map((ingredient) => ingredient.inventoryItemId),
        });
      }
      for (const addon of item.addons ?? []) variantConsumptions.push({ variantId: addon.variantId, quantity: addon.quantity });
    }

    const requiredByIngredient = new Map<string, number>();
    for (const consumption of variantConsumptions) {
      const recipe = await this.recipes.findByVariantId(consumption.variantId);
      const activeVersion = recipe?.activeVersion;
      if (!activeVersion) continue;
      for (const ingredient of activeVersion.ingredients) {
        if (consumption.excludedIngredientIds?.includes(ingredient.ingredientItemId)) continue;
        const current = requiredByIngredient.get(ingredient.ingredientItemId) ?? 0;
        requiredByIngredient.set(ingredient.ingredientItemId, current + ingredient.quantity * consumption.quantity);
      }
    }

    for (const [ingredientItemId, requiredQty] of requiredByIngredient) {
      const inventoryItem = await this.inventoryItems.findById(ingredientItemId);
      if (!inventoryItem) continue;
      const allowNegative = inventoryItem.negativeStockPolicy === "ALLOW_WITH_APPROVAL" && !!command.stockApproved;
      if (!allowNegative) {
        const balance = await this.movements.getBalance(command.branchId, ingredientItemId);
        if (balance - requiredQty < 0) throw new InsufficientStockForOrderError(inventoryItem.name);
      }
    }

    const customerContact = await this.resolveCustomerContact(command);
    const delivery = await this.resolveDelivery({ ...command, deliveryFee: command.deliveryFee ?? carriedDeliveryFee });
    const order = Order.register({ ...command, ...customerContact, ...delivery, items: resolvedItems });
    if (carriedOrderNumber !== null) order.assignOrderNumber(carriedOrderNumber);
    if (command.replacesOrderId) order.markAsEditOf(command.replacesOrderId);
    await this.orders.save(order);

    let costOfGoodsSold = 0;
    let costIncomplete = false;
    const sortedIngredients = [...requiredByIngredient.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    for (const [ingredientItemId, requiredQty] of sortedIngredients) {
      const inventoryItem = await this.inventoryItems.findById(ingredientItemId);
      const allowNegative = inventoryItem?.negativeStockPolicy === "ALLOW_WITH_APPROVAL" && !!command.stockApproved;
      const movement = StockMovement.register({
        inventoryItemId: ingredientItemId,
        branchId: command.branchId,
        movementType: "CONSUMPTION",
        quantityDelta: -requiredQty,
        referenceType: "order",
        referenceId: order.id,
        performedBy: command.createdBy,
        unitCost: inventoryItem?.unitCost ?? null,
      });
      if (movement.totalCost === null) costIncomplete = true;
      else costOfGoodsSold += movement.totalCost;
      try {
        await this.movements.recordMovement(movement, { allowNegativeBalance: allowNegative });
      } catch (err) {
        if (err instanceof InsufficientStockError) throw new InsufficientStockForOrderError(inventoryItem?.name ?? ingredientItemId);
        throw err;
      }
    }

    await this.eventBus.publish(
      new OrderRegisteredEvent(
        order.id,
        order.branchId,
        order.total,
        command.createdBy ?? null,
        order.paymentMethodId,
        Math.round(costOfGoodsSold * 100) / 100,
        costIncomplete
      )
    );

    return order;
  }

  private async withoutIngredientsOf(variantId: string, inventoryItemIds: string[]): Promise<WithoutIngredient[]> {
    const uniqueIds = [...new Set(inventoryItemIds)];
    if (uniqueIds.length === 0) return [];
    const recipe = await this.recipes.findByVariantId(variantId);
    const recipeIngredientIds = new Set((recipe?.activeVersion?.ingredients ?? []).map((ingredient) => ingredient.ingredientItemId));
    const result: WithoutIngredient[] = [];
    for (const inventoryItemId of uniqueIds) {
      if (!recipeIngredientIds.has(inventoryItemId)) throw new WithoutIngredientNotInRecipeError();
      const inventoryItem = await this.inventoryItems.findById(inventoryItemId);
      result.push({ inventoryItemId, name: inventoryItem?.name ?? "مكوّن" });
    }
    return result;
  }

  private priceFor(variant: { price: number; talabatPrice: number }, source: OrderSource | undefined): number {
    return source === "talabat" ? variant.talabatPrice : variant.price;
  }

  private async resolveDelivery(command: RegisterOrderCommand): Promise<{ deliveryAreaId: string | null; deliveryFee: number }> {
    if (command.orderType !== "delivery") return { deliveryAreaId: null, deliveryFee: 0 };
    if (!command.deliveryAreaId) return { deliveryAreaId: null, deliveryFee: command.deliveryFee ?? 0 };
    const area = await this.deliveryAreas.findById(command.deliveryAreaId);
    if (!area || !area.isActive) throw new DeliveryAreaNotFoundForOrderError();
    return { deliveryAreaId: area.id, deliveryFee: command.deliveryFee ?? area.deliveryFee };
  }

  private async resolveCustomerContact(command: RegisterOrderCommand) {
    if (!command.customerId) return {};
    const customer = await this.customers.findById(command.customerId);
    if (!customer) throw new CustomerNotFoundForOrderError();
    const contact = customer.orderContact({ phone: command.customerPhone, addressId: command.customerAddressId });
    const addressDetails = contact.addressDetails ?? command.addressDetails ?? null;
    if (command.orderType === "delivery" && !addressDetails) throw new DeliveryAddressRequiredError();
    return {
      customerId: customer.id,
      customerName: contact.customerName ?? command.customerName ?? null,
      customerPhone: contact.customerPhone,
      addressDetails: command.orderType === "delivery" ? addressDetails : null,
    };
  }
}
