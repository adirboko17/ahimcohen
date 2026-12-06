import "server-only";
import { CART_GIFT_ID_ATTRIBUTE, CART_GIFT_PRODUCT_TAG } from "@/lib/cart-rewards";
import { storefront } from "./client";
import { ShopifyError } from "./config";
import { CART_CREATE, CART_DISCOUNT_CODES_UPDATE, CART_LINES_ADD, CART_LINES_REMOVE, CART_LINES_UPDATE } from "./operations";
import type { CartLineDraft, CartLineUpdate, ShopifyCart, ShopifyCartLine, ShopifyMoney } from "./types";

const VARIANT_ID = /^gid:\/\/shopify\/ProductVariant\/\d+$/;
const CART_ID = /^gid:\/\/shopify\/Cart\/[A-Za-z0-9_-]{8,}$/;
const LINE_ID = /^gid:\/\/shopify\/CartLine\/[A-Za-z0-9_-]{4,}$/;

type RawAllocation = { discountedAmount?: { amount?: string | null; currencyCode?: string | null } | null };

type RawCart = {
  id: string;
  updatedAt?: string;
  checkoutUrl: string;
  totalQuantity: number;
  cost?: {
    subtotalAmount?: { amount?: string | null; currencyCode?: string | null } | null;
    totalAmount?: { amount?: string | null; currencyCode?: string | null } | null;
  } | null;
  lines?: {
    nodes?: {
      id: string;
      quantity: number;
      attributes?: { key: string; value?: string | null }[] | null;
      productDiscounts?: RawAllocation[] | null;
      allDiscounts?: RawAllocation[] | null;
      cost?: RawCart["cost"];
      merchandise?: (import("@shopify/hydrogen").AnalyticsCartLine["merchandise"] & { product?: { tags?: string[] } }) | null;
    }[];
  };
};

type CartPayload = {
  cart: RawCart | null;
  userErrors: { field?: string[] | null; message: string }[];
};

export async function createCart(lines: CartLineDraft[], buyerIp?: string, discountCodes: string[] = [], buyerRequest?: Pick<Headers, "get">) {
  const input = { lines: lines.map(toCartLineInput), ...(discountCodes.length ? { discountCodes } : {}) };
  const data = await storefront<{ cartCreate: CartPayload }>(CART_CREATE, { input }, buyerIp, buyerRequest);
  return readCart(data.cartCreate);
}

export async function addCartLines(cartId: string, lines: CartLineDraft[], buyerIp?: string) {
  const data = await storefront<{ cartLinesAdd: CartPayload }>(
    CART_LINES_ADD,
    { cartId: assertId(cartId, CART_ID, "cart"), lines: lines.map(toCartLineInput) },
    buyerIp,
  );
  return readCart(data.cartLinesAdd);
}

export async function applyCartDiscountCodes(cart: ShopifyCart, codes: string[], buyerIp?: string, buyerRequest?: Pick<Headers, "get">) {
  const data = await storefront<{ cartDiscountCodesUpdate: CartPayload }>(
    CART_DISCOUNT_CODES_UPDATE, { cartId: cart.id, codes }, buyerIp, buyerRequest,
  );
  return readCart(data.cartDiscountCodesUpdate);
}

export async function updateCartLines(cartId: string, lines: CartLineUpdate[], buyerIp?: string) {
  const updates = lines.map((line) => ({
    id: assertId(line.id, LINE_ID, "cart line"),
    quantity: assertQuantity(line.quantity),
  }));
  const data = await storefront<{ cartLinesUpdate: CartPayload }>(
    CART_LINES_UPDATE,
    { cartId: assertId(cartId, CART_ID, "cart"), lines: updates },
    buyerIp,
  );
  return readCart(data.cartLinesUpdate);
}

export async function removeCartLines(cartId: string, lineIds: string[], buyerIp?: string) {
  const ids = lineIds.map((id) => assertId(id, LINE_ID, "cart line"));
  const data = await storefront<{ cartLinesRemove: CartPayload }>(
    CART_LINES_REMOVE,
    { cartId: assertId(cartId, CART_ID, "cart"), lineIds: ids },
    buyerIp,
  );
  return readCart(data.cartLinesRemove);
}

function toCartLineInput(line: CartLineDraft) {
  return {
    merchandiseId: assertId(line.merchandiseId, VARIANT_ID, "variant"),
    quantity: assertQuantity(line.quantity),
    attributes: (line.attributes ?? [])
      .filter((attribute) => attribute.key.trim() && attribute.value.trim())
      .slice(0, 250)
      .map((attribute) => ({ key: attribute.key.slice(0, 80), value: attribute.value.slice(0, 200) })),
  };
}

function readCart(payload: CartPayload): ShopifyCart {
  if (payload.userErrors?.length) {
    throw new ShopifyError(payload.userErrors.map((error) => error.message).filter(Boolean).join(" "));
  }
  if (!payload.cart?.checkoutUrl) throw new ShopifyError("Shopify did not return a checkout URL.");
  const checkoutUrl = new URL(payload.cart.checkoutUrl);
  if (checkoutUrl.protocol !== "https:") throw new ShopifyError("Shopify returned an invalid checkout URL.");
  return {
    id: payload.cart.id,
    ...(payload.cart.updatedAt && { analytics: {
      // The Shopify cart key and checkout URL must never enter analytics.
      id: payload.cart.id.split("?")[0],
      updatedAt: payload.cart.updatedAt,
      cost: { totalAmount: { currencyCode: payload.cart.cost?.totalAmount?.currencyCode ?? "ILS" } },
      lines: { nodes: (payload.cart.lines?.nodes ?? []).flatMap(line => {
        if (!line.merchandise?.product?.id) return [];
        // Product tags are internal and stay out of analytics.
        const { tags: _tags, ...product } = line.merchandise.product;
        return [{ id: line.id.split("?")[0], quantity: line.quantity, merchandise: { ...line.merchandise, product } }];
      }) },
    } }),
    checkoutUrl: checkoutUrl.toString(),
    totalQuantity: payload.cart.totalQuantity,
    subtotal: money(payload.cart.cost?.subtotalAmount),
    total: money(payload.cart.cost?.totalAmount),
    orderDiscounts: (payload.cart.lines?.nodes ?? []).flatMap(orderDiscount),
    lines: (payload.cart.lines?.nodes ?? []).map(mapLine),
  };
}

type RawLine = NonNullable<NonNullable<RawCart["lines"]>["nodes"]>[number];
const cents = (value: number) => Math.round(value * 100) / 100;
const allocated = (list?: RawAllocation[] | null) =>
  (list ?? []).reduce((total, allocation) => total + Number(money(allocation.discountedAmount)?.amount ?? 0), 0);

/** The share of order discounts on a line: all of its allocations minus the product-level ones. */
function orderDiscount(line: RawLine): ShopifyMoney[] {
  const amount = cents(allocated(line.allDiscounts) - allocated(line.productDiscounts));
  const currencyCode = line.cost?.subtotalAmount?.currencyCode;
  return amount > 0 && currencyCode ? [{ amount: amount.toFixed(2), currencyCode }] : [];
}

/** After product discounts only, since order discounts are reported separately. */
function lineTotal(line: RawLine) {
  const subtotal = money(line.cost?.subtotalAmount);
  if (!line.allDiscounts || !subtotal) return money(line.cost?.totalAmount);
  return { amount: Math.max(0, cents(Number(subtotal.amount) - allocated(line.productDiscounts))).toFixed(2), currencyCode: subtotal.currencyCode };
}

function mapLine(line: RawLine): ShopifyCartLine {
  const productTitle = line.merchandise?.product?.title;
  const variantTitle = line.merchandise?.title;
  const title = [productTitle, variantTitle && variantTitle !== "Default Title" ? variantTitle : ""]
    .filter(Boolean)
    .join(" · ");
  const gift = line.attributes?.find(attribute => attribute.key === CART_GIFT_ID_ATTRIBUTE)?.value;
  return {
    id: line.id,
    quantity: line.quantity,
    subtotal: money(line.cost?.subtotalAmount),
    total: lineTotal(line),
    merchandiseId: line.merchandise?.id ?? null,
    title: title || null,
    ...(gift && { gift }),
    ...(line.merchandise?.product?.tags?.includes(CART_GIFT_PRODUCT_TAG) && { giftProduct: true }),
  };
}

function money(value: { amount?: string | null; currencyCode?: string | null } | null | undefined): ShopifyMoney | null {
  if (!value?.amount || !value.currencyCode) return null;
  return { amount: value.amount, currencyCode: value.currencyCode };
}

function assertId(value: string, pattern: RegExp, label: string) {
  const id = value.trim();
  if (!pattern.test(id)) throw new ShopifyError(`Invalid Shopify ${label} id.`, 400);
  return id;
}

function assertQuantity(value: number) {
  if (!Number.isInteger(value) || value < 1 || value > 250) {
    throw new ShopifyError("Quantity must be a whole number from 1 to 250.", 400);
  }
  return value;
}
