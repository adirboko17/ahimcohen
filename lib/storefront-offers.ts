import { bundleCartProductId, publishedQuantityBundles, publishedQuantityOffers, siteDiscountExclusions, visibleQuantityOffers,
  type AdminStore, type FeaturedQuantityBundle, type PublishedQuantityOffer } from "./admin/models";
import { isProductSoldOut, productSubcategories, type Product } from "./catalog";
import { wholeDiscountPercent } from "./discount-percent";
import { managedQuantityOffer, quantityOffer, type QuantityOffer } from "./quantity-offers";

export type OfferPagePromotion = {
  unit: "percent" | "fixed";
  amount: number;
  scope: "all" | "product" | "category";
  productId: string;
  category: string;
  excludeBundles: boolean;
  excludeSale: boolean;
  automatic?: boolean;
  label: string;
  code?: string;
};

export type OfferSettings = {
  managedOffers?: readonly PublishedQuantityOffer[];
  featuredBundles?: readonly FeaturedQuantityBundle[];
  offerPagePromotions?: readonly OfferPagePromotion[];
  hiddenOfferProductIds?: readonly string[];
  offerBundleIds?: readonly string[];
  ownedAutomaticProductIds?: readonly string[];
  featuredOfferIds?: readonly string[];
  manualOfferIds?: readonly string[];
};

export type StorefrontOffer = {
  product: Product;
  title: string;
  href: string;
  price: number;
  regular: number;
  bundle?: QuantityOffer;
  linkedProductId?: string;
  saleVariant?: Product["saleVariant"];
};

export type ProductPromotion = StorefrontOffer & { options?: StorefrontOffer[] };

export function storefrontOfferSettings(store: AdminStore): OfferSettings {
  return {
    managedOffers: publishedQuantityOffers(visibleQuantityOffers(store)),
    featuredBundles: publishedQuantityBundles(store.bundles),
  };
}

export function offersPageSettings(store: AdminStore): OfferSettings {
  const hidden = new Set<string>();
  for (const campaign of store.saleCampaigns ?? []) {
    if (campaign.showOnOffers === false) {
      for (const variant of campaign.variants) hidden.add(variant.productId);
    }
  }
  const offerPagePromotions = (store.priceOffers ?? []).flatMap((offer): OfferPagePromotion[] => offer.active && offer.showOnOffers ? [{
    unit: offer.unit, amount: offer.amount, scope: offer.scope, productId: offer.productId, category: offer.category,
    excludeBundles: offer.excludeBundles, excludeSale: offer.excludeSale, automatic: offer.automatic, label: offer.label,
    ...(offer.code ? { code: offer.code } : {}),
  }] : []);
  return {
    ...storefrontOfferSettings(store),
    offerPagePromotions,
    hiddenOfferProductIds: [...hidden],
    offerBundleIds: store.bundles.flatMap(bundle => bundle.bundleProductId ? [bundle.bundleProductId] : []),
    ownedAutomaticProductIds: [...siteDiscountExclusions(store)],
    featuredOfferIds: store.featuredOfferIds ?? [],
    manualOfferIds: store.manualOfferIds ?? [],
  };
}

function offerPrice(price: number, unit: "percent" | "fixed", amount: number) {
  if (!(price > 0) || !(amount > 0)) return price;
  const next = unit === "percent" ? Math.round(price * (100 - amount)) / 100 : Math.round((price - amount) * 100) / 100;
  return next > 0 && next < price ? next : price;
}

function inCategory(product: Product, path: string) {
  let parsed: unknown;
  try { parsed = JSON.parse(path); } catch { return false; }
  if (!Array.isArray(parsed) || parsed.length !== 2 || typeof parsed[0] !== "string" || typeof parsed[1] !== "string") return false;
  const [parentId, sub] = parsed;
  const categories = product.cats?.length ? product.cats : [product.cat];
  if (!categories.includes(parentId)) return false;
  return !sub || productSubcategories(product, parentId).includes(sub);
}

function promotionCovers(product: Product, promo: OfferPagePromotion, bundleIds: ReadonlySet<string>) {
  if (product.bundleSourceId) return false;
  if (promo.excludeBundles && bundleIds.has(product.id)) return false;
  if (promo.excludeSale && product.was != null && product.was > product.price) return false;
  if (promo.scope === "product") return product.id === promo.productId;
  if (promo.scope === "category") return inCategory(product, promo.category);
  return promo.scope === "all";
}

function listedDeal(product: Product, promotions: readonly OfferPagePromotion[], bundleIds: ReadonlySet<string>, owned: ReadonlySet<string>) {
  const keepsOwnDiscount = owned.has(product.id) || promotions.some(promo => promo.automatic && promo.scope === "product" && promo.productId === product.id);
  let best: { price: number; regular: number; label: string } | undefined;
  for (const promo of promotions) {
    if (keepsOwnDiscount && promo.scope !== "product") continue;
    if (!promotionCovers(product, promo, bundleIds)) continue;
    const next = offerPrice(product.price, promo.unit, promo.amount);
    const regular = product.was != null && product.was > product.price ? product.was : product.price;
    if (!(next < regular) || (best && next >= best.price)) continue;
    best = { price: next, regular, label: promo.code ? `קופון ${promo.code}` : promo.label };
  }
  return best;
}

function purchasableBundle(source: Product, pack: Product) {
  const sourceStock = new Set(source.choices?.filter(choice => choice.available).map(choice => choice.id));
  return !pack.choices?.length || pack.choices.some(choice => choice.available && (!choice.sourceVariantId || sourceStock.has(choice.sourceVariantId)));
}

export function storefrontOffers(
  products: Product[],
  findProduct: (id: string) => Product | undefined = (id) => products.find(product => product.id === id),
  settings: OfferSettings = {},
) {
  const { managedOffers = [], featuredBundles = [] } = settings;
  const bundles: (StorefrontOffer & { bundle: QuantityOffer })[] = [];
  const seen = new Set<string>();
  const addBundle = (product: Product, offer: QuantityOffer | null, query: string, linkedProductId?: string) => {
    if (!offer?.regularTotal || Math.round(offer.saving * 100) <= 0) return;
    const key = JSON.stringify([product.id, offer.quantity]);
    if (seen.has(key)) return;
    seen.add(key);
    const href = `/p/${encodeURIComponent(product.id)}?${query}`;
    bundles.push({ product, title: offer.title, href, price: offer.total, regular: offer.regularTotal, bundle: offer, linkedProductId });
  };

  const publishedTiers: FeaturedQuantityBundle[] = [...managedOffers.map(offer => ({ ...offer, managed: true })), ...featuredBundles];
  for (const { productId, id, quantity, total, linkedProductId, managed } of publishedTiers) {
    const product = findProduct(productId);
    if (!product || product.quantityOfferHidden) continue;
    const pack = linkedProductId && linkedProductId !== productId ? findProduct(linkedProductId) : undefined;
    if (linkedProductId && (!pack || isProductSoldOut(pack))) continue;
    if (managed) {
      const mapped = findProduct(bundleCartProductId(id));
      if (mapped?.bundleSourceId !== productId || !purchasableBundle(product, mapped)) continue;
    } else if (!pack && isProductSoldOut(product)) continue;
    const price = pack?.price ?? total;
    if (price !== undefined) addBundle(product, managedQuantityOffer(product, quantity, price), `bundle=${encodeURIComponent(id)}`, pack?.id);
  }

  const discounted: StorefrontOffer[] = [];
  const hidden = new Set(settings.hiddenOfferProductIds ?? []);
  const listed = settings.offerPagePromotions ?? [];
  const bundleIds = new Set(settings.offerBundleIds ?? []);
  const owned = new Set(settings.ownedAutomaticProductIds ?? []);
  for (const product of products) {
    if (product.bundleSourceId || isProductSoldOut(product)) continue;
    const offer = quantityOffer(product);
    addBundle(product, offer, "quantity-offer=1");
    if (hidden.has(product.id)) continue;
    const { saleVariant } = product;
    const price = saleVariant?.price ?? product.price;
    const regular = saleVariant?.regular ?? product.was;
    if (!Number.isFinite(price) || price <= 0 || regular === undefined || !Number.isFinite(regular) || Math.round((regular - price) * 100) <= 0) continue;
    if (offer?.kind === "pack" && offer.total === price && offer.regularTotal === regular) continue;
    const query = new URLSearchParams();
    if (saleVariant?.color) query.set("color", saleVariant.color);
    if (saleVariant?.size) query.set("size", saleVariant.size);
    const href = `/p/${encodeURIComponent(product.id)}${query.size ? `?${query}` : ""}`;
    discounted.push({ product, title: product.name, href, price, regular, saleVariant });
  }
  const listedIds = new Set(discounted.map(offer => offer.product.id));
  for (const product of products) {
    if (!listed.length || product.bundleSourceId || isProductSoldOut(product) || hidden.has(product.id) || listedIds.has(product.id)) continue;
    const deal = listedDeal(product, listed, bundleIds, owned);
    if (!deal) continue;
    discounted.push({
      product: deal.label ? { ...product, promoLabel: deal.label } : product,
      title: product.name, href: `/p/${encodeURIComponent(product.id)}`, price: deal.price, regular: deal.regular,
    });
    listedIds.add(product.id);
  }
  const bundled = new Set(bundles.map(offer => offer.product.id));
  for (const id of settings.manualOfferIds ?? []) {
    const product = findProduct(id);
    if (!product || product.bundleSourceId || isProductSoldOut(product) || listedIds.has(id) || bundled.has(id)) continue;
    listedIds.add(id);
    const regular = product.was != null && product.was > product.price ? product.was : product.price;
    discounted.push({ product, title: product.name, href: `/p/${encodeURIComponent(id)}`, price: product.price, regular });
  }
  // Keep every tier's own price and product-page selection on one card.
  const byProduct = new Map<string, typeof bundles>();
  for (const offer of bundles) {
    const group = byProduct.get(offer.product.id);
    if (group) group.push(offer);
    else byProduct.set(offer.product.id, [offer]);
  }
  const sales = new Map(discounted.map(offer => [offer.product.id, offer]));
  const grouped = Array.from(byProduct.values(), tiers => {
    tiers.sort((a, b) => a.bundle.quantity - b.bundle.quantity);
    const first = tiers[0];
    const single = sales.get(first.product.id);
    sales.delete(first.product.id);
    return { ...first, options: single ? [single, ...tiers] : tiers };
  });
  return { discounted: Array.from(sales.values()), bundles: grouped };
}

export function markStorefrontPromotions(products: Product[], settings: OfferSettings): Product[] {
  const byId = new Map(products.map(product => [product.id, product]));
  const { discounted, bundles } = storefrontOffers(products, id => byId.get(id), settings);
  const promotions = new Map<string, NonNullable<Product["promotion"]>>();
  for (const { product, options } of bundles) {
    promotions.set(product.id, options.every(option => option.bundle) ? "quantity" : "sale");
    for (const option of options) {
      // A linked pack opens its own product page after the storefront redirect.
      if (option.linkedProductId && !promotions.has(option.linkedProductId)) promotions.set(option.linkedProductId, "quantity");
    }
  }
  for (const { product } of discounted) promotions.set(product.id, "sale");
  return products.map(product => {
    const promotion = promotions.get(product.id);
    return promotion ? { ...product, promotion } : product;
  });
}

export function offerPercentage({ price, regular }: StorefrontOffer) {
  return wholeDiscountPercent(Math.round(regular * 100), Math.round(price * 100));
}
