import type { ProductPromotion, storefrontOffers } from "./storefront-offers";

export function heroDeals({ discounted, bundles }: ReturnType<typeof storefrontOffers>) {
  const featured: ProductPromotion[] = [];
  for (let index = 0; featured.length < 7 && (discounted[index] || bundles[index]); index++) {
    if (discounted[index]) featured.push(discounted[index]);
    if (bundles[index] && featured.length < 7) featured.push(bundles[index]);
  }
  return featured;
}
