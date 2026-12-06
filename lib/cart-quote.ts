import type { CartLineDraft, ShopifyCart, ShopifyMoney } from "./shopify/types";

export type CartQuote = {
  analytics?: import("@shopify/hydrogen").AnalyticsCart;
  regular: number;
  /** Lines after product discounts, before order discounts. */
  subtotal: number;
  /** Lines that count toward a gift tier: gift products are excluded. */
  giftBasis: number;
  orderDiscount: number;
  total: number;
  savings: number;
  /** By variant id; a claimed gift is kept apart under `gift:<tier id>`. */
  lines: Record<string, { quantity: number; regular: number; total: number }>;
  /** Gift tiers Shopify did not make free, so their lines were left out of the cart. */
  rejectedGifts?: string[];
};

const round = (value: number) => Math.round(value * 100) / 100;
function amount(money: ShopifyMoney | null) {
  const value = money?.amount ? Number(money.amount) : NaN;
  if (!Number.isFinite(value) || value < 0 || money?.currencyCode !== "ILS") throw new Error("Invalid price");
  return value;
}

// Shopify decides which units qualify. In particular, some offers apply only once.
export function cartQuote(cart: ShopifyCart, requested: CartLineDraft[]): CartQuote {
  const lines: CartQuote["lines"] = {};
  let giftBasis = 0;
  for (const line of cart.lines) {
    if (!line.merchandiseId) throw new Error("Missing variant");
    const entry = lines[line.gift ? `gift:${line.gift}` : line.merchandiseId] ??= { quantity: 0, regular: 0, total: 0 };
    entry.quantity += line.quantity;
    entry.regular = round(entry.regular + amount(line.subtotal));
    entry.total = round(entry.total + amount(line.total));
    if (!line.gift && !line.giftProduct) giftBasis = round(giftBasis + amount(line.total));
  }
  const requestedQuantities = new Map<string, number>();
  for (const line of requested) {
    const key = line.configurationKey?.startsWith("gift:") ? line.configurationKey : line.merchandiseId;
    requestedQuantities.set(key, (requestedQuantities.get(key) ?? 0) + line.quantity);
  }
  if (requestedQuantities.size !== Object.keys(lines).length || Array.from(requestedQuantities).some(([id, quantity]) => lines[id]?.quantity !== quantity)) {
    throw new Error("Cart quantity changed");
  }
  const regular = round(Object.values(lines).reduce((sum, line) => sum + line.regular, 0));
  const subtotal = round(Object.values(lines).reduce((sum, line) => sum + line.total, 0));
  const orderDiscount = round(Math.min(subtotal, (cart.orderDiscounts ?? []).reduce((sum, money) => sum + amount(money), 0)));
  const total = round(subtotal - orderDiscount);
  return {
    regular, subtotal, giftBasis, orderDiscount, total, savings: round(Math.max(0, regular - total)), lines,
    ...(cart.analytics && { analytics: cart.analytics }),
  };
}
