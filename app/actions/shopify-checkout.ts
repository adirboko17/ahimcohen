"use server";

import { headers } from "next/headers";
import { PM } from "@/lib/catalog";
import { applyCartDiscountCodes, createCart } from "@/lib/shopify/cart";
import { ShopifyError } from "@/lib/shopify/config";
import { findVariantForSelection } from "@/lib/shopify/products";
import type { CartLineDraft } from "@/lib/shopify/types";
import { cartQuote } from "@/lib/cart-quote";
import { checkoutReceipt } from "@/lib/shopify/checkout-status";
import { activeCartCouponTiers, managedDiscountCodes } from "@/lib/admin/commerce";
import type { PackUnit } from "@/lib/types";

type CheckoutLine = { pid: string; color: string; size: string; qty: number; variantId?: string; packUnits?: PackUnit[]; gift?: string };

export async function beginShopifyCheckout(lines: CheckoutLine[], expectedTotal?: number) {
  const result = await prepareCart(lines, true);
  if (!result.ok) return result;
  if (result.rejectedGifts.length) {
    return { ok: false as const, error: "המתנה שבסל עדיין לא אושרה בקופה. עדכנו את הסל ונסו שוב." };
  }
  if (expectedTotal !== undefined) {
    try {
      const quote = cartQuote(result.cart, result.drafts);
      if (!Number.isFinite(expectedTotal) || Math.abs(quote.total - expectedTotal) > .01) {
        return { ok: false as const, error: "המחיר התעדכן. בדקו את הסכום המעודכן ואשרו שוב את המעבר לתשלום." };
      }
    } catch {
      return { ok: false as const, error: "הכמות או המחיר השתנו. עדכנו את הסל ונסו שוב." };
    }
  }
  if ("giftCheckout" in result && result.giftCheckout) {
    try {
      const { createGiftCheckout } = await import("@/lib/shopify/gift-checkout");
      const draft = await createGiftCheckout(result.giftCheckout, cartQuote(result.cart, result.drafts));
      return { ok: true as const, checkoutUrl: draft.invoiceUrl, receipt: checkoutReceipt(draft.id) };
    } catch {
      return { ok: false as const, error: "לא הצלחנו לאשר את מחיר המתנה בקופה. רעננו את הסל ונסו שוב." };
    }
  }
  return { ok: true as const, checkoutUrl: result.cart.checkoutUrl, receipt: checkoutReceipt(result.cart.id) };
}

export async function quoteShopifyCart(lines: CheckoutLine[], shopperCart = false) {
  const result = await prepareCart(lines, shopperCart);
  if (!result.ok) return result;
  try {
    const quote = cartQuote(result.cart, result.drafts);
    return { ok: true as const, quote: result.rejectedGifts.length ? { ...quote, rejectedGifts: result.rejectedGifts } : quote };
  } catch {
    return { ok: false as const, error: "לא ניתן לאמת את המחיר או הכמות המבוקשת. נסו לעדכן את הסל." };
  }
}

async function prepareCart(lines: CheckoutLine[], shopperCart: boolean) {
  try {
    if (!Array.isArray(lines) || lines.length === 0 || lines.length > 50) {
      return { ok: false as const, error: "הסל ריק." };
    }
    const headerList = await headers();
    const buyerIp = headerList.get("x-forwarded-for")?.split(",")[0]?.trim() || headerList.get("x-real-ip")?.trim() || undefined;
    const drafts: CartLineDraft[] = [];
    let resolveQuantityOffer: Awaited<ReturnType<typeof import("@/lib/admin/quantity-offer-cart").quantityOfferCartResolver>> | undefined;
    let resolveGift: Awaited<ReturnType<typeof import("@/lib/admin/cart-rewards").cartGiftResolver>> | undefined;
    const rejectedGifts: string[] = [];
    for (const line of lines) {
      const product = PM[line.pid];
      const qty = Number(line.qty);
      if (!Number.isInteger(qty) || qty < 1 || qty > 250) {
        return { ok: false as const, error: "אחד הפריטים בסל לא זמין." };
      }
      const directId = line.variantId?.trim() ?? "";
      if (line.gift !== undefined) {
        const gift = String(line.gift);
        resolveGift ??= await (await import("@/lib/admin/cart-rewards")).cartGiftResolver();
        const draft = drafts.some(item => item.configurationKey === `gift:${gift}`) ? null
          : resolveGift({ gift, pid: String(line.pid), qty, variantId: directId });
        if (draft) drafts.push(draft);
        else rejectedGifts.push(gift);
        continue;
      }
      if (line.packUnits !== undefined) {
        resolveQuantityOffer ??= await (await import("@/lib/admin/quantity-offer-cart")).quantityOfferCartResolver();
        const configured = resolveQuantityOffer(line.pid, directId, qty, line.packUnits);
        if (!configured) return { ok: false as const, error: "הרכב המארז השתנה. בחרו שוב את הווריאציה של כל יחידה." };
        drafts.push(configured);
        continue;
      }
      if (/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(directId)) {
        drafts.push({
          merchandiseId: directId,
          quantity: qty,
          attributes: [
            line.color ? { key: "צבע", value: String(line.color).slice(0, 80) } : null,
            line.size ? { key: "מידה", value: String(line.size).slice(0, 80) } : null,
          ].filter((attribute): attribute is { key: string; value: string } => attribute !== null),
        });
        continue;
      }
      if (!product) {
        return { ok: false as const, error: "אחד הפריטים בסל לא זמין." };
      }
      if (!product.sku) {
        return { ok: false as const, error: `למוצר ${product.name} אין מק״ט לחיבור ל-Shopify.` };
      }
      const variant = await findVariantForSelection({
        sku: product.sku,
        color: String(line.color ?? ""),
        size: String(line.size ?? ""),
        buyerIp,
      });
      if (!variant) {
        return { ok: false as const, error: `לא נמצאה ב-Shopify התאמה למק״ט ${product.sku} (${product.name}).` };
      }
      if (!variant.availableForSale) {
        return { ok: false as const, error: `${product.name} לא זמין כרגע לרכישה.` };
      }
      drafts.push({
        merchandiseId: variant.id,
        quantity: qty,
        attributes: [
          line.color ? { key: "צבע", value: String(line.color).slice(0, 80) } : null,
          line.size ? { key: "מידה", value: String(line.size).slice(0, 80) } : null,
        ].filter((attribute): attribute is { key: string; value: string } => attribute !== null),
      });
    }
    const merged = mergeDrafts(drafts);
    const paid = merged.filter(line => line.giftThreshold === undefined);
    if (!paid.length) return { ok: false as const, error: "יש להוסיף לסל מוצר לרכישה." };
    const [discountCodes, couponTiers] = await Promise.all([
      managedDiscountCodes(paid),
      activeCartCouponTiers(),
    ]);
    const buyerRequest = shopperCart ? headerList : undefined;
    const base = await createCart(paid, buyerIp, discountCodes.length ? discountCodes : undefined, buyerRequest);
    const subtotal = couponTiers.length ? cartQuote(base, paid).subtotal : 0;
    const tier = couponTiers.findLast(item => subtotal >= item.threshold);
    const codes = tier?.code ? [...discountCodes, tier.code] : discountCodes;
    const cart = tier?.code ? await applyCartDiscountCodes(base, codes, buyerIp, buyerRequest) : base;
    const result = { ok: true as const, cart, drafts: paid, rejectedGifts };
    if (paid.length === merged.length) return result;

    const paidQuote = cartQuote(cart, paid);
    const gifts = merged.filter(line => {
      if (line.giftThreshold === undefined) return false;
      if (paidQuote.giftBasis >= line.giftThreshold && line.giftThreshold > 0) return true;
      rejectedGifts.push(line.configurationKey!.slice(5));
      return false;
    });
    if (!gifts.length) return result;
    const items = [...paid, ...gifts];
    const native = await createCart(items, buyerIp, codes, buyerRequest);
    const nativeQuote = cartQuote(native, items);
    const giftLines = native.lines.filter(line => line.gift);
    if (nativeQuote.total === paidQuote.total && giftLines.every(line => Number(line.total?.amount) === 0)
      && Object.entries(paidQuote.lines).every(([key, line]) => line.total === nativeQuote.lines[key]?.total)) {
      return { ...result, cart: native, drafts: items };
    }

    // Native Buy X Get Y excludes product-discounted purchases. Preserve Shopify's
    // paid basket and validate the selected gift variants at zero on a draft.
    const combined = { ...cart, analytics: native.analytics, lines: [...cart.lines,
      ...giftLines.map(line => ({ ...line, total: { amount: "0.00", currencyCode: "ILS" } }))] };
    const giftCheckout = { items, codes };
    const { calculateGiftCheckout } = await import("@/lib/shopify/gift-checkout");
    await calculateGiftCheckout(giftCheckout, cartQuote(combined, items));
    return { ...result, cart: combined, drafts: items, giftCheckout };
  } catch (error) {
    if (error instanceof ShopifyError) return { ok: false as const, error: hebrewShopifyError(error.message) };
    return { ok: false as const, error: "לא הצלחנו לפתוח את הקופה של Shopify." };
  }
}

function mergeDrafts(lines: CartLineDraft[]) {
  const merged = new Map<string, CartLineDraft>();
  for (const line of lines) {
    const key = line.configurationKey ? JSON.stringify([line.merchandiseId, line.configurationKey]) : line.merchandiseId;
    const current = merged.get(key);
    if (!current) {
      merged.set(key, { ...line, attributes: line.attributes ?? [] });
      continue;
    }
    current.quantity += line.quantity;
  }
  return [...merged.values()];
}

function hebrewShopifyError(message: string) {
  if (/private Storefront token|SHOPIFY_STORE_DOMAIN|SHOPIFY_STOREFRONT/.test(message)) {
    return "חיבור Shopify עדיין לא מוגדר בשרת.";
  }
  if (/refused the/.test(message)) return "Shopify דחה את מפתח הגישה.";
  return "Shopify לא הצליח לפתוח קופה. נסו שוב.";
}
