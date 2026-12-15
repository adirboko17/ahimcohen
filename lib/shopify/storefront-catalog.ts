import "server-only";
import { cache } from "react";
import { readAdminStore } from "@/lib/admin/storage";
import { applyApprovedFaces } from "@/lib/admin/face-reviews";
import { CATS } from "@/lib/catalog";
import { storefrontCategories } from "@/lib/category-placement";
import { applyCategoryAdjustments } from "@/lib/category-sorting";
import { loadShopCatalog } from "./load-catalog";

export const loadStorefrontCatalog = cache(async (requireFresh = false) => {
  const [catalog, store] = await Promise.all([loadShopCatalog(requireFresh), readAdminStore()]);
  return applyCategoryAdjustments(applyApprovedFaces(catalog.products, store.faceDecisions), catalog.categories, storefrontCategories(CATS, store.categoryPlacements),
    catalog.categorySources ?? {}, store.categoryAdjustments ?? {});
});

export async function storefrontCategoryDefinition(id: string) {
  const store = await readAdminStore();
  return storefrontCategories(CATS, store.categoryPlacements).find(category => category.id === id);
}
