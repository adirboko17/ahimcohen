import { KITS, type Product } from "./catalog";
import type { CatalogView } from "./catalog-view";
import { bundleCartProductId, type AdminBundle, type AdminStore } from "./admin/models";
import { heroDeals } from "./hero-deals";
import { storefrontOffers, type OfferSettings } from "./storefront-offers";
import { featuredUnder100, productsUnder100 } from "./under-100";
import { kitCartProductId } from "./kits";

export type HomeKit = Pick<AdminBundle, "id" | "name" | "items" | "total" | "bundleProductId"> & { cartProductId?: string; kit?: true };
export type BudgetPick = { productId: string; choiceId?: string };

export const winterBannerProductId = "ahim-16d0c6eb9436254a-15407763554491";
const arrivalLimit = 10;

export function storefrontProductBundles(settings: Pick<AdminStore, "kits" | "bundles">): HomeKit[] {
  const kits = settings.kits.filter(kit => kit.active).map(({ id, name, items, total }) => ({
    id, name, items, total, cartProductId: kitCartProductId(id), kit: true as const,
  }));
  const bundles = settings.bundles.filter(bundle => bundle.active && bundle.items.length > 1)
    .map(({ id, name, items, total, bundleProductId, sourceVariantIds }) => ({
      id, name, items, total, bundleProductId, cartProductId: sourceVariantIds ? bundleCartProductId(id) : undefined,
    }));
  return [...kits, ...bundles];
}

export function visibleProductBundles(product: CatalogView["product"], bundles: HomeKit[]) {
  const candidates: HomeKit[] = bundles.length ? bundles : KITS;
  return candidates.filter(kit => kit.items.every(([id]) => product(id))
    && (!kit.bundleProductId || product(kit.bundleProductId)) && (!kit.cartProductId || product(kit.cartProductId)));
}

export function latestArrivals(products: Product[]) {
  return products.flatMap((product) => {
    const published = Date.parse(product.publishedAt ?? "");
    const image = product.imgs?.[0];
    if (!Number.isFinite(published) || !image) return [];
    if (product.choices?.length && !product.choices.some((choice) => choice.available)) return [];
    return [{ product, image, published }];
  }).sort((a, b) => b.published - a.published || a.product.id.localeCompare(b.product.id, "he"))
    .slice(0, arrivalLimit);
}

export function homeSections({ products, categories, product }: CatalogView, offerSettings: OfferSettings | undefined, bundles: HomeKit[]) {
  const pictured = products.filter((item) => item.imgs?.[0]);
  const winter = categories.find((category) => category.id === "winter");
  return {
    deals: heroDeals(storefrontOffers(products, product, offerSettings)),
    best: (pictured.length ? pictured : products).slice(0, 8),
    winterBannerProduct: product(winterBannerProductId),
    winterLinks: (winter?.subs ?? []).slice(0, 3).map((name) => ({
      name,
      image: products.find((item) => item.cat === winter?.id && item.sub === name && item.imgs?.[0])?.imgs?.[0],
    })),
    kits: visibleProductBundles(product, bundles),
  };
}

/** Chosen on the server from the complete catalog, so the tiles don't change once it loads in the browser. */
export function budgetPicks(products: Product[], seed: number): BudgetPick[] {
  return featuredUnder100(productsUnder100(products), seed).map(({ product, choice }) => ({ productId: product.id, choiceId: choice?.id }));
}
