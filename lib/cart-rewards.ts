export type CartDiscountTier = { id: string; threshold: number; amount: number; discountId?: string; signature?: string; code?: string };
export type CartGiftTier = {
  id: string; threshold: number; kind: "shipping" | "product"; title: string;
  productId?: string; shopifyProductId?: string; discountId?: string; signature?: string;
};
export type CartRewards = {
  discounts: { active: boolean; unit: "fixed" | "percent"; combineWithCoupons: boolean; tiers: CartDiscountTier[]; draftTiers?: CartDiscountTier[] };
  gifts: { active: boolean; tiers: CartGiftTier[] };
};

export type PublicCartRewards = {
  unit: "fixed" | "percent";
  discounts: { threshold: number; amount: number }[];
  gifts: { id: string; threshold: number; kind: "shipping" | "product"; title: string; productId?: string }[];
};

/** Amounts Shopify measures the cart against, after product discounts. */
export type RewardBasis = { subtotal: number; giftBasis: number; total: number };

export type RewardMilestone = {
  key: string; kind: "discount" | "shipping" | "gift"; threshold: number; label: string;
  reached: boolean; remaining: number; giftId?: string; productId?: string;
};

export const CART_GIFT_ATTRIBUTE = "מתנה";
/** Shopify hides attributes that start with an underscore from the buyer. */
export const CART_GIFT_ID_ATTRIBUTE = "_ahim_gift";
export const CART_GIFT_PRODUCT_TAG = "ahim-cart-gift";
export const MAX_REWARD_TIERS = 6;

export const emptyCartRewards = (): CartRewards => ({
  discounts: { active: false, unit: "fixed", combineWithCoupons: false, tiers: [] },
  gifts: { active: false, tiers: [] },
});

export function publicCartRewards(rewards: CartRewards | undefined, legacyFreeShipping?: number): PublicCartRewards {
  const discounts = rewards?.discounts.active ? rewards.discounts.tiers : [];
  const gifts = rewards?.gifts.active ? rewards.gifts.tiers : [];
  const shipping = gifts.some(gift => gift.kind === "shipping");
  return {
    unit: rewards?.discounts.unit ?? "fixed",
    discounts: discounts.map(({ threshold, amount }) => ({ threshold, amount })).sort((a, b) => a.threshold - b.threshold),
    gifts: [
      ...gifts.map(({ id, threshold, kind, title, productId }) => ({ id, threshold, kind, title, ...(kind === "product" && productId ? { productId } : {}) })),
      // The storefront already promises free shipping from this amount.
      ...(!shipping && legacyFreeShipping ? [{ id: "shipping", threshold: legacyFreeShipping, kind: "shipping" as const, title: "משלוח חינם" }] : []),
    ].sort((a, b) => a.threshold - b.threshold),
  };
}

export function discountLabel(unit: PublicCartRewards["unit"], amount: number) {
  return unit === "percent" ? `${amount}% הנחה` : `${amount} ₪ הנחה`;
}

export function giftLabel(gift: Pick<PublicCartRewards["gifts"][number], "kind" | "title">) {
  return gift.kind === "shipping" ? gift.title || "משלוח חינם" : `${gift.title} מתנה`;
}

const round = (value: number) => Math.round(value * 100) / 100;

export function rewardMilestones(rewards: PublicCartRewards | undefined, basis: RewardBasis): RewardMilestone[] {
  if (!rewards) return [];
  const milestone = (key: string, kind: RewardMilestone["kind"], threshold: number, label: string, value: number, extra = {}) =>
    ({ key, kind, threshold, label, reached: value >= threshold, remaining: round(Math.max(0, threshold - value)), ...extra });
  return [
    ...rewards.discounts.map(tier => milestone(`discount:${tier.threshold}`, "discount", tier.threshold, discountLabel(rewards.unit, tier.amount), basis.subtotal)),
    ...rewards.gifts.map(gift => gift.kind === "shipping"
      ? milestone(`gift:${gift.id}`, "shipping", gift.threshold, giftLabel(gift), basis.total, { giftId: gift.id })
      : milestone(`gift:${gift.id}`, "gift", gift.threshold, giftLabel(gift), basis.giftBasis, { giftId: gift.id, productId: gift.productId })),
  ].sort((a, b) => a.threshold - b.threshold || a.key.localeCompare(b.key));
}

/** Advance through configured thresholds, with shipping first at a shared threshold. */
export function rewardSummary(milestones: RewardMilestone[]) {
  const priority = { shipping: 0, gift: 1, discount: 2 };
  const upcoming = milestones.filter(item => !item.reached)
    .sort((a, b) => a.threshold - b.threshold || priority[a.kind] - priority[b.kind]);
  const next = upcoming[0];
  const targets = upcoming.filter(item => item.threshold === next.threshold && item.remaining === next.remaining);
  const discount = milestones.filter(item => item.kind === "discount" && item.reached).at(-1);
  const earned = milestones.filter(item => item.reached && (item.kind !== "discount" || item === discount));
  return { next, targets, earned };
}

export function eligibleGiftIds(rewards: PublicCartRewards | undefined, giftBasis: number) {
  return new Set((rewards?.gifts ?? []).filter(gift => gift.kind === "product" && gift.productId && giftBasis >= gift.threshold).map(gift => gift.id));
}

export function giftLineKey(giftId: string) {
  return `gift:${giftId}`;
}
