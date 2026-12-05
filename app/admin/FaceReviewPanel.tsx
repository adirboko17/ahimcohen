import { CATS, productSubcategories } from "@/lib/catalog";
import { applyCategoryAdjustments } from "@/lib/category-sorting";
import { storefrontCategories } from "@/lib/category-placement";
import { matchesReviewProduct, faceDrafts, preparationIssue, productPhotoUrls } from "@/lib/admin/face-reviews";
import type { AdminStore } from "@/lib/admin/models";
import type { ShopCatalog } from "@/lib/shopify/load-catalog";
import survey from "@/lib/admin/face-review-survey.json";
import { FaceReviewQueue, type ReviewPhoto } from "./FaceReviewQueue";

const surveyed: Record<string, boolean> = survey;

export function FaceReviewPanel({ catalog, store, selected }: { catalog: ShopCatalog; store: AdminStore; selected?: string }) {
  const { categories, products } = applyCategoryAdjustments(catalog.products, catalog.categories,
    storefrontCategories(CATS, store.categoryPlacements), catalog.categorySources ?? {}, store.categoryAdjustments ?? {});
  const options = categories.flatMap(category => ["", ...category.subs].map(sub => ({
    key: category.id + "/" + sub, category: category.id, sub,
    label: sub ? category.name + " / " + sub : category.name,
  })));
  const choice = options.find(item => item.key === selected) ?? options.find(item => item.key === "acc/כובעים") ?? options[0];
  if (!choice) return <p>אין קטגוריות זמינות בקטלוג.</p>;
  const photos: ReviewPhoto[] = [];
  for (const product of products) {
    if (!(product.cats ?? [product.cat]).includes(choice.category) || product.bundleSourceId) continue;
    if (choice.sub && !productSubcategories(product, choice.category).includes(choice.sub)) continue;
    for (const source of productPhotoUrls(product)) {
      const draft = faceDrafts.find(item => matchesReviewProduct(item, product.id) && item.source === source);
      const issue = preparationIssue(product.id, source, draft?.id);
      if (!draft && !issue && surveyed[source] === false) continue;
      photos.push({ productId: product.id, name: product.name, sku: product.sku, source,
        draftId: draft?.id, issue, knownFace: surveyed[source] === true, status: draft ? store.faceDecisions?.[draft.id] ?? "pending" : undefined });
    }
  }
  return <FaceReviewQueue key={choice.key} selected={choice.key} categories={options} photos={photos} />;
}
