import { bundleCartProductId, publishedQuantityBundles, publishedQuantityOffers, visibleQuantityOffers,
  type AdminStore, type FeaturedQuantityBundle, type PublishedQuantityOffer } from "./admin/models";
import { isProductSoldOut, type Product } from "./catalog";
import { managedQuantityOffer, quantityOffer, type QuantityOffer } from "./quantity-offers";

export type OfferSettings = {
  managedOffers?: readonly PublishedQuantityOffer[];
  featuredBundles?: readonly FeaturedQuantityBundle[];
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

function purchasableBundle(source: Product, pack: Product) {
  const sourceStock = new Set(source.choices?.filter(choice => choice.available).map(choice => choice.id));
  return !pack.choices?.length || pack.choices.some(choice => choice.available && (!choice.sourceVariantId || sourceStock.has(choice.sourceVariantId)));
}

export function storefrontOffers(
  products: Product[],
  findProduct: (id: string) => Product | undefined = (id) => products.find(product => product.id === id),
  { managedOffers = [], featuredBundles = [] }: OfferSettings = {},
) {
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
  for (const product of products) {
    if (product.bundleSourceId || isProductSoldOut(product)) continue;
    const offer = quantityOffer(product);
    addBundle(product, offer, "quantity-offer=1");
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
  return Math.floor(((regular - price) / regular) * 100 + 1e-8);
}
