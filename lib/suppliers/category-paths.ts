import type { Category } from "../catalog";
import { storefrontSubcategory, storefrontSubcategoryParent } from "../category-placement";
import { adjustedCategoryPaths, categoryPathKey, type CategoryAdjustment } from "../category-sorting";
import type { SupplierCollectionOption } from "./storefront-collections";

type CollectionPath = SupplierCollectionOption["paths"][number];

export function supplierCategoryOptions(categories: Category[], collections: SupplierCollectionOption[]) {
  const byPath = new Map<string, SupplierCollectionOption[]>();
  for (const collection of collections) {
    if (!collection.manual || !collection.published) continue;
    for (const path of collection.paths) {
      const key = categoryPathKey({ parentId: storefrontSubcategoryParent(path.parentId, path.sub), sub: storefrontSubcategory(path.parentId, path.sub) });
      const list = byPath.get(key) ?? [];
      list.push(collection);
      byPath.set(key, list);
    }
  }
  return categories.map(({ id: parentId, name: parent, subs }) => ({
    parentId, parent,
    options: ["", ...subs].map(sub => {
      const key = categoryPathKey({ parentId, sub });
      const matches = byPath.get(key) ?? [];
      const preferred = matches.find(collection => collection.paths.length === 1 && collection.title === (sub || parent)) ??
        matches.find(collection => collection.paths.length === 1) ?? matches[0];
      return { key, parentId, parent, sub, ids: matches.map(collection => collection.id), preferred: preferred?.id };
    }),
  }));
}

export function supplierProductCategoryPaths(
  categories: Category[], paths: CollectionPath[], adjustment?: CategoryAdjustment,
): CollectionPath[] {
  const byId = new Map(categories.map(category => [category.id, category]));
  const current = new Map<string, CollectionPath>();
  const normalized = paths.map(({ parentId, sub }) => ({ parentId: storefrontSubcategoryParent(parentId, sub), sub }));
  for (const { parentId, sub: originalSub } of adjustedCategoryPaths(normalized, adjustment)) {
    const category = byId.get(parentId);
    const sub = storefrontSubcategory(parentId, originalSub);
    if (!category || (sub && !category.subs.includes(sub))) continue;
    const path = { parentId, parent: category.name, sub };
    current.set(categoryPathKey(path), path);
  }
  return [...current.values()];
}

export type SupplierCategoryOption = ReturnType<typeof supplierCategoryOptions>[number]["options"][number];

export function categoryIsPicked(option: SupplierCategoryOption, picked: string[]) {
  return picked.includes(option.key) || option.ids.some(id => picked.includes(id));
}

export function toggleSupplierCategory(option: SupplierCategoryOption, picked: string[]) {
  if (categoryIsPicked(option, picked)) return picked.filter(value => value !== option.key && !option.ids.includes(value));
  return [...picked, option.preferred ?? option.key];
}

export function supplierCategoryFields(groups: ReturnType<typeof supplierCategoryOptions>, collections: SupplierCollectionOption[], picked: string[]) {
  return {
    collection: collections.filter(item => item.manual && picked.includes(item.id)).map(item => item.id),
    categoryPath: groups.flatMap(group => group.options.filter(option => picked.includes(option.key)).map(option => option.key)),
  };
}
