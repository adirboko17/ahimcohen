import "server-only";
import { readAdminStore } from "@/lib/admin/storage";
import { CATS } from "@/lib/catalog";
import { outdoorFootwear, storefrontCategories } from "@/lib/category-placement";
import { shopDomain } from "@/lib/shopify/config";
import { detectSupplierBrand, supplierBrandName, type SupplierBrand } from "./brand";
import { readSupplierDefaultBrand } from "./brand-settings";
import { prices } from "./catalog-batch";
import { isOutdoorFootwear, outdoorFootwearCollection } from "./category-matching";
import { suggestedProductCategoryIds } from "./category-review";
import { readSupplierReviewCollections } from "./category-review-cache";
import { supplierCategoryOptions, supplierProductCategoryPaths } from "./category-paths";
import { publicationStates } from "./publication";
import type { SupplierProduct } from "./redback";
import { supplierCollectionMemberships } from "./shopify";
import { getSite } from "./sites";
import { getPreview } from "./storage";
import type { SupplierCollectionOption } from "./storefront-collections";

export type SupplierProductCard = {
  id: string;
  domain: string;
  row: { snapshot: SupplierProduct; revision: string; scanned_at: string };
  brand: SupplierBrand;
  selected: string[];
  proposedCategory?: { id: string; parent: string; sub: string };
  collections: SupplierCollectionOption[];
  categoryGroups: ReturnType<typeof supplierCategoryOptions>;
  linkedPaths?: SupplierCollectionOption["paths"];
  shopifyUrl?: string;
  canPublish: boolean;
  siteUrl?: string;
  scanError: string | null;
  finalPrices: Record<string, number>;
  issue?: { message: string; run: string; locked: boolean };
};

export async function readSupplierProductCard(domain: string, item: string): Promise<SupplierProductCard> {
  if (!/^\d+$/.test(item)) throw new Error("מזהה המוצר אינו תקין.");
  const [site, defaultBrand, row, collections, store] = await Promise.all([
    getSite(domain),
    readSupplierDefaultBrand(domain),
    getPreview(domain, item),
    readSupplierReviewCollections(),
    readAdminStore(),
  ]);
  if (!row) throw new Error("המוצר לא נמצא בקטלוג הספק.");
  if (row.review_state === "ignored") throw new Error("המוצר הוסר מהייבוא.");
  const gid = row.shopify_product_id;
  const [[state], memberships] = gid
    ? await Promise.all([publicationStates([gid]), supplierCollectionMemberships([gid])])
    : [[], undefined];
  const storedBrand = supplierBrandName(state?.vendor ?? row.draft_snapshot?.brand);
  const selected = gid ? memberships?.get(gid) ?? row.collection_ids :
    row.collection_ids.length ? row.collection_ids : suggestedProductCategoryIds(row.snapshot, row.category_ids, site, collections);
  const categories = storefrontCategories(CATS, store.categoryPlacements);
  const linkedPaths = gid ? supplierProductCategoryPaths(categories,
    collections.filter(collection => selected.includes(collection.id)).flatMap(collection => collection.paths),
    store.categoryAdjustments?.[gid]) : undefined;
  const needsOutdoorReview = isOutdoorFootwear(row.snapshot) && !(linkedPaths
    ? linkedPaths.some(path => path.parentId === outdoorFootwear.id && path.sub === outdoorFootwear.sub)
    : selected.includes(outdoorFootwearCollection(collections) ?? ""));
  const issue = site.issues.find(entry => entry.id === item);
  return {
    ...(issue && { issue: { message: issue.message, run: site.pull_started_at || "",
      locked: site.state === "queued" || site.state === "running" } }),
    id: item,
    domain,
    row: { snapshot: row.snapshot, revision: row.revision, scanned_at: row.scanned_at },
    brand: gid ? { name: storedBrand, evidence: storedBrand ? "source" : "missing" } : detectSupplierBrand(row.snapshot, defaultBrand),
    selected,
    categoryGroups: supplierCategoryOptions(categories, collections),
    linkedPaths,
    proposedCategory: needsOutdoorReview ? outdoorFootwear : undefined,
    collections: gid ? collections : collections.filter(collection => collection.manual),
    shopifyUrl: gid ? `https://${shopDomain()}/admin/products/${gid.split("/").pop()}` : undefined,
    canPublish: !gid || !!state && ["ACTIVE", "DRAFT"].includes(state.status) && !(state.status === "ACTIVE" && state.onSite),
    siteUrl: state?.status === "ACTIVE" && state.onSite ? "/p/" + encodeURIComponent(state.handle) : undefined,
    scanError: row.scan_error,
    finalPrices: Object.fromEntries(prices(row, site).map(variant => [variant.id, variant.price])),
  };
}
