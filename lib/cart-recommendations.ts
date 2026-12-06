import type { Product, VariantChoice } from "./catalog";
import { rewardMilestones, rewardSummary, type PublicCartRewards, type RewardBasis } from "./cart-rewards";
import { checkoutUnit } from "./pricing";
import type { CartLine } from "./types";

export type CartSuggestion = { product: Product; options: { variant: VariantChoice; price: number }[] };

export function cartRecommendations(products: Product[], cart: CartLine[], rewards: PublicCartRewards, basis: RewardBasis) {
  const milestones = rewardMilestones(rewards, basis);
  const { next } = rewardSummary(milestones);
  const suggestions: CartSuggestion[] = [];
  if (!next) return { next, suggestions };

  const excluded = new Set(cart.map(line => line.pid));
  for (const gift of rewards.gifts) if (gift.productId) excluded.add(gift.productId);
  const tierDiscount = (subtotal: number) => {
    const amount = rewards.discounts.findLast(tier => subtotal >= tier.threshold)?.amount ?? 0;
    return rewards.unit === "fixed" ? amount : Math.round(subtotal * amount) / 100;
  };
  const currentDiscount = tierDiscount(basis.subtotal);
  const coversGap = (price: number) => {
    if (price < next.remaining) return false;
    // Adding a unit can also unlock an order discount and reduce the shipping basis.
    if (next.kind !== "shipping" || !rewards.discounts.length) return true;
    const extraDiscount = tierDiscount(Math.round((basis.subtotal + price) * 100) / 100) - currentDiscount;
    return Math.round((basis.total + price - extraDiscount) * 100) >= Math.round(next.threshold * 100);
  };
  for (const product of products) {
    if (excluded.has(product.id) || product.bundleSourceId || product.kitItems || product.setContents) continue;
    const options: CartSuggestion["options"] = [];
    const seen = new Set<string>();
    for (const variant of product.choices ?? []) {
      // The cart resolves a color/size pair to the first matching catalog variant.
      const key = JSON.stringify([variant.color.trim().toLowerCase(), variant.size.trim().toLowerCase()]);
      if (seen.has(key)) continue;
      seen.add(key);
      if (!variant.available) continue;
      const price = checkoutUnit(variant.price, product.price, product.checkoutPrice, variant.checkoutPrice);
      if (Number.isFinite(price) && price > 0 && coversGap(price)) options.push({ variant, price });
    }
    if (options.length) suggestions.push({ product, options: options.sort((a, b) => a.price - b.price) });
  }
  suggestions.sort((a, b) => a.options[0].price - b.options[0].price);
  return { next, suggestions: suggestions.slice(0, 3) };
}
