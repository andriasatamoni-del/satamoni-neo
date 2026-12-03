import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { apiRequest } from "../../shared/api/client";
import { useCan } from "../../shared/auth/AuthContext";
import { PERMISSION } from "../../shared/auth/permissions";
import { PageHeader } from "../../shared/ui/PageHeader";
import { Tabs, usePermittedTabs, type TabItem } from "../../shared/ui/Tabs";
import { MenuRecipesTab } from "../production/MenuRecipesTab";
import { RecipeLinksTab } from "../production/RecipeLinksTab";
import type { MenuCategory } from "./catalogTypes";
import { CategoriesTab } from "./CategoriesTab";
import { CombosTab } from "./CombosTab";
import { MenuItemsTab } from "./MenuItemsTab";

const RECIPE_PERMS = [PERMISSION.CATALOG_ITEMS_VIEW, PERMISSION.CATALOG_RECIPES_MANAGE];

const TABS: readonly TabItem[] = [
  { key: "items", label: "الأصناف" },
  { key: "recipes", label: "الوصفات", perm: RECIPE_PERMS },
  { key: "recipe-links", label: "ربط المنيو بالوصفات", perm: RECIPE_PERMS },
  { key: "combos", label: "العروض" },
  { key: "categories", label: "الأقسام" },
];

export function CatalogPage() {
  const allowed = useCan();
  const canManage = allowed(PERMISSION.CATALOG_ITEMS_MANAGE);
  const [searchParams, setSearchParams] = useSearchParams();
  const { tabs, active, setActive } = usePermittedTabs(TABS, searchParams.get("tab") ?? undefined);
  const categoriesQuery = useQuery({ queryKey: ["catalog", "categories"], queryFn: () => apiRequest<MenuCategory[]>("/catalog/categories") });
  const categories = categoriesQuery.data ?? [];
  const ingredientsQuery = useQuery({
    queryKey: ["inventory", "items"],
    queryFn: () => apiRequest<{ id: string; name: string; unit: string }[]>("/inventory/items"),
    enabled: active === "recipes" && allowed(PERMISSION.INVENTORY_ITEMS_VIEW, PERMISSION.INVENTORY_ITEMS_MANAGE),
  });

  return (
    <div>
      <PageHeader title="قائمة الطعام" description="الأصناف والإضافات والوصفات والعروض والأقسام" />
      <Tabs tabs={tabs} active={active} onChange={setActive} />
      {active === "items" && <MenuItemsTab canManage={canManage} categories={categories} />}
      {active === "recipes" && <MenuRecipesTab ingredients={ingredientsQuery.data ?? []} canManageRecipes={allowed(PERMISSION.CATALOG_RECIPES_MANAGE)} />}
      {active === "recipe-links" && (
        <RecipeLinksTab
          canAssign={allowed(PERMISSION.CATALOG_ITEMS_MANAGE, PERMISSION.CATALOG_RECIPES_MANAGE)}
          highlightItemId={searchParams.get("item")}
          onClearHighlight={() =>
            setSearchParams(
              (prev) => {
                const next = new URLSearchParams(prev);
                next.delete("item");
                return next;
              },
              { replace: true }
            )
          }
        />
      )}
      {active === "combos" && <CombosTab canManage={canManage} />}
      {active === "categories" && <CategoriesTab canManage={canManage} categories={categories} />}
    </div>
  );
}
