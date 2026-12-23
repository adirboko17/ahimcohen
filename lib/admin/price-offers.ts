import { productSubcategories, type Product } from "@/lib/catalog";
import type { PriceOffer } from "./models";

export function productSaleCents(regular: number, percent: number) {
  return Math.round(Math.round(regular * 100) * (10000 - Math.round(percent * 100)) / 10000);
}

// Shopify prices and cached offers refresh independently during a conversion.
// Only ignore the old percentage when the entire product reflects that sale.
function reflectsProductSale(product: Product, offer: PriceOffer) {
  if (offer.scope !== "product" || offer.unit !== "percent") return false;
  const matches = (price: number, regular?: number) => regular != null && regular > price
    && productSaleCents(regular, offer.amount) === Math.round(price * 100);
  return matches(product.price, product.was)
    && (product.choices?.every(choice => matches(choice.price, choice.compareAtPrice)) ?? true);
}

export function discountedAmount(price: number, unit: "percent" | "fixed", amount: number) {
  if (!(price > 0) || !(amount > 0)) return price;
  const next = unit === "percent"
    ? Math.round(price * (100 - amount)) / 100
    : Math.round((price - amount) * 100) / 100;
  return next > 0 && next < price ? next : price;
}

export function productInCategory(product: Product, path: string) {
  let parsed: unknown;
  try { parsed = JSON.parse(path); } catch { return false; }
  if (!Array.isArray(parsed) || parsed.length !== 2 || typeof parsed[0] !== "string" || typeof parsed[1] !== "string") return false;
  const [parentId, sub] = parsed as [string, string];
  const categories = product.cats?.length ? product.cats : [product.cat];
  if (!categories.includes(parentId)) return false;
  if (!sub) return true;
  return productSubcategories(product, parentId).includes(sub);
}

function offerMatches(product: Product, offer: PriceOffer, bundleIds: ReadonlySet<string>) {
  if (product.bundleSourceId) return false;
  if (offer.excludeBundles && bundleIds.has(product.id)) return false;
  if (offer.excludeSale && product.was != null && product.was > product.price) return false;
  if (offer.scope === "product") return product.id === offer.productId;
  if (offer.scope === "category") return productInCategory(product, offer.category);
  return offer.scope === "all";
}

function ownAutomaticDiscount(product: Product, offers: PriceOffer[]) {
  return offers.some(offer => offer.scope === "product" && offer.productId === product.id
    && (offer.automatic === true || offer.id.includes("DiscountAutomatic")));
}

export function applyPriceOffers(products: Product[], offers: PriceOffer[] | undefined, bundleIds: ReadonlySet<string>, ownedProductIds?: ReadonlySet<string>) {
  const active = (offers ?? []).filter(offer => offer.active && (offer.showPrice || offer.label));
  if (!active.length) return products;
  return products.map(product => {
    const keepsOwnDiscount = ownedProductIds?.has(product.id) === true || ownAutomaticDiscount(product, active);
    let price = product.price;
    let checkout = product.price;
    let choices = product.choices;
    let label = product.promoLabel;
    let priced = false;
    let checkoutPriced = false;
    let labeled = false;
    for (const offer of active) {
      if (keepsOwnDiscount && offer.scope !== "product") continue;
      if (!offerMatches(product, offer, bundleIds)) continue;
      if (offer.label && !labeled) {
        label = offer.label;
        labeled = true;
      }
      const atCheckout = offer.automatic === true || offer.id.includes("DiscountAutomatic");
      if (!offer.showPrice && !atCheckout) continue;
      if (atCheckout && reflectsProductSale(product, offer)) continue;
      const next = offer.showPrice ? discountedAmount(price, offer.unit, offer.amount) : price;
      const nextCheckout = atCheckout ? discountedAmount(checkout, offer.unit, offer.amount) : checkout;
      if (offer.showPrice && next < price) {
        price = next;
        priced = true;
      }
      if (atCheckout && nextCheckout < checkout) {
        checkout = nextCheckout;
        checkoutPriced = true;
      }
      if (offer.showPrice || atCheckout) choices = choices?.map(choice => {
        let updated = choice;
        if (offer.showPrice) {
          const current = updated.offerPrice ?? updated.price;
          const discounted = discountedAmount(current, offer.unit, offer.amount);
          if (discounted < current) updated = { ...updated, offerPrice: discounted };
        }
        if (atCheckout) {
          const current = updated.checkoutPrice ?? updated.price;
          const discounted = discountedAmount(current, offer.unit, offer.amount);
          if (discounted < current) updated = { ...updated, checkoutPrice: discounted };
        }
        return updated;
      });
    }
    if (!priced && !checkoutPriced && label === product.promoLabel) return product;
    return {
      ...product, ...(priced && { offerPrice: price }), ...(checkoutPriced && { checkoutPrice: checkout }),
      ...(choices && choices !== product.choices && { choices }), promoLabel: label,
    };
  });
}

export function plannedSalePrice(price: string, compareAt: string | null, unit: "percent" | "fixed", amount: number) {
  const selling = Number(price);
  const regular = compareAt != null && Number(compareAt) > selling ? Number(compareAt) : selling;
  const next = discountedAmount(selling, unit, amount);
  if (!(next < regular)) return null;
  return { price: next.toFixed(2), compareAtPrice: regular.toFixed(2) };
}
