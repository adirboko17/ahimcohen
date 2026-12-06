import type { Product } from "./catalog";
import type { CatalogView } from "./catalog-view";
import type { PublishedBundle } from "./admin/models";
import { brandProducts, type Brand } from "./brands";
import { businessProductOptions } from "./business-quotes";
import { homeSections, latestArrivals, type BudgetPick, type HomeKit } from "./home-sections";
import { searchCatalogProducts } from "./product-search";
import { productRecommendations, setCartId, type ProductSet } from "./product-sets";
import { storefrontOffers, type OfferSettings } from "./storefront-offers";
import { productsUnder100 } from "./under-100";

/**
 * Chooses the products a page renders. Each selector must run the same
 * functions as the page's components, so that running them again on just the
 * chosen products gives the same result as on the complete catalog.
 */
export type CatalogSelector = (view: CatalogView) => Iterable<Product | undefined>;

/** Records every product looked up by id while a selector runs. */
export function recordLookups(view: CatalogView) {
  const used = new Set<string>();
  return {
    used,
    view: { ...view, product: (id: string) => {
      const found = view.product(id);
      if (found) used.add(found.id);
      return found;
    } },
  };
}

/** The chosen products plus the products their cart lines refer to, in catalog order. */
export function seedProducts(all: Product[], ids: Iterable<string>): Product[] {
  const byId = new Map(all.map(product => [product.id, product]));
  const wanted = new Set<string>();
  const add = (id: string) => {
    const product = byId.get(id);
    if (!product || wanted.has(id)) return;
    wanted.add(id);
    if (product.bundleSourceId) add(product.bundleSourceId);
    for (const part of product.setContents?.productIds ?? []) add(part);
    for (const [part] of product.kitItems ?? []) add(part);
  };
  for (const id of ids) add(id);
  return all.filter(product => wanted.has(product.id));
}

export function selectSeed(view: CatalogView, all: Product[], select: CatalogSelector) {
  const recorder = recordLookups(view);
  const chosen = [...select(recorder.view)].flatMap(product => product ? [product.id] : []);
  return seedProducts(all, [...chosen, ...recorder.used]);
}

const offerProducts = ({ discounted, bundles }: ReturnType<typeof storefrontOffers>) => [
  ...discounted.map(offer => offer.product),
  ...bundles.flatMap(offer => [offer.product, ...offer.options.map(option => option.product)]),
];

const bundleProducts = (bundles: HomeKit[], product: CatalogView["product"]) => bundles.flatMap(kit => [
  ...kit.items.map(([id]) => product(id)),
  kit.bundleProductId ? product(kit.bundleProductId) : undefined,
  kit.cartProductId ? product(kit.cartProductId) : undefined,
]);

export const catalogSelectors = {
  home: (offerSettings: OfferSettings | undefined, bundles: HomeKit[], budget: BudgetPick[]): CatalogSelector => view => {
    const { deals, best, winterBannerProduct, winterLinks, kits } = homeSections(view, offerSettings, bundles);
    const winter = view.categories.find(category => category.id === "winter");
    return [
      ...deals.flatMap(deal => [deal.product, ...(deal.options ?? []).map(option => option.product)]),
      ...best,
      winterBannerProduct,
      ...winterLinks.map(({ name }) => view.products.find(item => item.cat === winter?.id && item.sub === name && item.imgs?.[0])),
      ...bundleProducts(kits, view.product),
      ...latestArrivals(view.products).map(({ product }) => product),
      ...budget.map(({ productId }) => view.product(productId)),
    ];
  },
  productBundles: (bundles: HomeKit[]): CatalogSelector => view => bundleProducts(bundles, view.product),
  product: (id: string, setting: ProductSet | undefined, bundles: PublishedBundle[]): CatalogSelector => view => {
    const base = view.product(id);
    if (!base) return [];
    const { accessories, extras, related } = productRecommendations(base, view.products, setting);
    return [
      base, ...accessories, ...extras, ...related,
      ...bundles.flatMap(bundle => [bundle.cartProductId, bundle.productId].map(item => item ? view.product(item) : undefined)),
      setting?.offer && view.product(setCartId(setting.offer)),
    ];
  },
  category: (id: string): CatalogSelector => view => view.productsInCategory(id),
  brand: (brand: Brand): CatalogSelector => view => brandProducts(view.products, brand),
  under100: (): CatalogSelector => view => productsUnder100(view.products).map(({ product }) => product),
  offers: (settings: OfferSettings): CatalogSelector => view => offerProducts(storefrontOffers(view.products, view.product, settings)),
  business: (productIds: string[] | undefined): CatalogSelector => view => businessProductOptions(view.products, productIds).map(({ product }) => product),
  search: (query: string): CatalogSelector => view => searchCatalogProducts(view.products, view.category, query).map(({ product }) => product),
  everything: (): CatalogSelector => view => view.products,
};
