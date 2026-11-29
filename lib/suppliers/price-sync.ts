import "server-only";
import { adminGraphQL } from "@/lib/shopify/admin-bundles";
import { catalogPrice, pricedProduct, productDomain } from "./catalog-model";
import type { SupplierProduct, SupplierVariant } from "./redback";
import type { SupplierShopifyProduct } from "./shopify";
import { saveCorrectedDraftPrices, shopFilter, supplierRequest, type Preview } from "./storage";

type Stamp = { regular: number; price: number };
type PriceState = Pick<SupplierShopifyProduct["variants"]["nodes"][number], "id" | "price" | "compareAtPrice" | "syncedPrice" | "manualPrice">;
const priceFields = `id price compareAtPrice syncedPrice:metafield(namespace:"ahim_supplier",key:"synced_price"){jsonValue}
  manualPrice:metafield(namespace:"ahim_admin",key:"manual_price"){jsonValue}`;

// The stamp is written atomically with the price in Shopify. It survives an interrupted scan
// even if the database did not receive the new approved snapshot.
export async function syncSupplierPrices(row: Preview, token: string, product: SupplierShopifyProduct, fresh: SupplierProduct) {
  const approved = row.draft_snapshot;
  if (!approved || row.manual_price !== null || row.review_state === "ignored" || (fresh.currency && fresh.currency !== "ILS")) return false;
  const source = new Map(fresh.variants.map(v => [v.id, v]));
  const previousSource = new Map(row.snapshot.variants.map(v => [v.id, v]));
  const live = new Map(product.variants.nodes.map(v => [v.source?.value, v]));
  const replacements = new Map<string, SupplierVariant>();
  const candidates: { approved: SupplierVariant; source: SupplierVariant; shop: PriceState; regular: number }[] = [];
  for (const variant of approved.variants) {
    const shop = live.get(variant.id);
    const scanned = source.get(variant.id);
    if (!shop || !scanned || variant.keepShopifyPrice || shop.manualPrice?.jsonValue === true) continue;
    const stamp = shop.syncedPrice?.jsonValue;
    const previous = previousSource.get(variant.id);
    const lastRegular = stamp?.regular ?? variant.supplierRegular ?? (previous && catalogPrice(previous.price, previous.regular));
    const regular = catalogPrice(scanned.price, scanned.regular);
    if (!Number.isFinite(regular) || regular < 0) throw new Error("מחיר הספק אינו תקין.");
    const expectedCompare = !stamp && variant.regular > variant.price ? variant.regular : null;
    const actualCompare = shop.compareAtPrice == null ? null : Number(shop.compareAtPrice);
    if (Number(shop.price) !== (stamp?.price ?? variant.price) || actualCompare !== expectedCompare) {
      replacements.set(variant.id, { ...variant, keepShopifyPrice: true });
    } else if (lastRegular !== undefined && lastRegular !== regular) {
      candidates.push({ approved: variant, source: scanned, shop, regular });
    } else if (variant.supplierRegular !== regular || (stamp && variant.price !== stamp.price)) {
      const price = stamp?.price ?? variant.price;
      replacements.set(variant.id, { ...variant, price, regular: stamp?.price ?? variant.regular, supplierRegular: regular });
    }
  }

  let changed = false;
  if (candidates.length) {
    const [site] = await supplierRequest<{ percent: number }>("ahim_supplier_sites", "GET", {
      ...shopFilter(), domain: "eq." + productDomain(row.snapshot), removed_at: "is.null", select: "percent",
    });
    if (!site) throw new Error("הספק אינו פעיל.");
    const targets = pricedProduct({ ...fresh, variants: candidates.map(c => c.source) }, site.percent ?? 0, null).variants;
    for (let i = 0; i < candidates.length; i += 250) {
      const batch = candidates.slice(i, i + 250);
      // Re-read after stock verification and immediately before the price mutation.
      const { nodes } = await adminGraphQL<{ nodes: (PriceState | null)[] }>(
        `query CheckSupplierPrices($ids:[ID!]!){nodes(ids:$ids){... on ProductVariant{${priceFields}}}}`, { ids: batch.map(c => c.shop.id) });
      const current = new Map(nodes.flatMap(v => v ? [[v.id, v] as const] : []));
      const updates = batch.flatMap((candidate, index) => {
        const now = current.get(candidate.shop.id);
        if (!now) throw new Error("הווריאציה המקושרת אינה זמינה לעדכון.");
        if (now.manualPrice?.jsonValue === true || Number(now.price) !== Number(candidate.shop.price) || now.compareAtPrice !== candidate.shop.compareAtPrice) {
          replacements.set(candidate.approved.id, { ...candidate.approved, keepShopifyPrice: true });
          return [];
        }
        const price = targets[i + index].price;
        const stamp: Stamp = { regular: candidate.regular, price };
        replacements.set(candidate.approved.id, { ...candidate.approved, price, regular: price, supplierRegular: stamp.regular });
        return [{ id: now.id, price: price.toFixed(2), ...(now.compareAtPrice != null && { compareAtPrice: null }), metafields: [{
          namespace: "ahim_supplier", key: "synced_price", type: "json", value: JSON.stringify(stamp),
        }] }];
      });
      if (!updates.length) continue;
      const { productVariantsBulkUpdate: result } = await adminGraphQL<{
        productVariantsBulkUpdate: { productVariants: PriceState[] | null; userErrors: { message: string }[] };
      }>(`mutation SyncSupplierPrices($id:ID!,$variants:[ProductVariantsBulkInput!]!){
        productVariantsBulkUpdate(productId:$id,variants:$variants,allowPartialUpdates:false){
          productVariants{${priceFields}} userErrors{message}}}`, { id: product.id, variants: updates });
      if (result.userErrors.length) throw new Error(result.userErrors.map(e => e.message).join(" · "));
      const saved = new Map(result.productVariants?.map(v => [v.id, v]));
      for (const update of updates) {
        const v = saved.get(update.id);
        const stamp: Stamp = JSON.parse(update.metafields[0].value);
        if (!v || v.compareAtPrice != null || Number(v.price) !== stamp.price || v.syncedPrice?.jsonValue.price !== stamp.price ||
            v.syncedPrice.jsonValue.regular !== stamp.regular) throw new Error("עדכון המחיר טרם אומת ב־Shopify.");
      }
      changed = true;
    }
  }
  if (replacements.size) await saveCorrectedDraftPrices(row, token, {
    ...approved, variants: approved.variants.map(v => replacements.get(v.id) ?? v),
  });
  return changed;
}
