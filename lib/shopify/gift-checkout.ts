import "server-only";
import type { CartQuote } from "../cart-quote";
import { CART_GIFT_ID_ATTRIBUTE } from "../cart-rewards";
import { adminGraphQL } from "./admin-bundles";
import type { CartLineDraft, ShopifyMoney } from "./types";

type GiftCheckout = { items: CartLineDraft[]; codes: string[] };
type Price = { presentmentMoney: ShopifyMoney };
type DraftLine = {
  variant: { id: string } | null;
  quantity: number;
  customAttributes: { key: string; value: string }[];
  discountedTotalSet: Price;
};
type Draft = { subtotalPriceSet: Price; totalPriceSet: Price };
type CreatedDraft = Draft & { id: string; invoiceUrl: string; lineItems: { nodes: DraftLine[] } };
type CalculatedDraft = Draft & { lineItems: DraftLine[] };

const fields = "subtotalPriceSet { presentmentMoney { amount currencyCode } } totalPriceSet { presentmentMoney { amount currencyCode } }";
const lineFields = "variant { id } quantity customAttributes { key value } discountedTotalSet { presentmentMoney { amount currencyCode } }";

function input({ items, codes }: GiftCheckout) {
  return {
    presentmentCurrencyCode: "ILS", acceptAutomaticDiscounts: true, allowDiscountCodesInCheckout: true,
    discountCodes: codes, tags: ["ahim-cart-gift-checkout"],
    lineItems: items.map(line => ({
      variantId: line.merchandiseId, quantity: line.quantity, customAttributes: line.attributes,
      ...(line.giftThreshold !== undefined && { priceOverride: { amount: "0.00", currencyCode: "ILS" } }),
    })),
  };
}

function cents(price: Price) {
  const value = Number(price.presentmentMoney.amount);
  if (price.presentmentMoney.currencyCode !== "ILS" || !Number.isFinite(value) || value < 0) throw new Error("Unexpected draft currency or price");
  return Math.round(value * 100);
}

function verify(draft: Draft, lines: DraftLine[], checkout: GiftCheckout, quote: CartQuote) {
  if (cents(draft.subtotalPriceSet) !== Math.round(quote.total * 100) || cents(draft.totalPriceSet) !== Math.round(quote.total * 100)) {
    throw new Error("Draft total changed");
  }
  const totals = new Map<string, { quantity: number; cents: number }>();
  for (const line of lines) {
    const gift = line.customAttributes.find(attribute => attribute.key === CART_GIFT_ID_ATTRIBUTE)?.value;
    const key = gift ? `gift:${gift}` : line.variant?.id;
    if (!key || !line.variant || (gift && !checkout.items.some(item => item.configurationKey === key && item.merchandiseId === line.variant?.id))) {
      throw new Error("Unexpected draft variant");
    }
    const total = totals.get(key) ?? { quantity: 0, cents: 0 };
    total.quantity += line.quantity;
    total.cents += cents(line.discountedTotalSet);
    totals.set(key, total);
  }
  if (totals.size !== Object.keys(quote.lines).length || Object.entries(quote.lines).some(([key, line]) => {
    const received = totals.get(key);
    return received?.quantity !== line.quantity || received.cents !== Math.round(line.total * 100);
  })) throw new Error("Draft lines changed");
}

export async function calculateGiftCheckout(checkout: GiftCheckout, quote: CartQuote) {
  const { draftOrderCalculate } = await adminGraphQL<{ draftOrderCalculate: { calculatedDraftOrder: CalculatedDraft | null; userErrors: { message: string }[] } }>(
    `mutation CalculateGiftCheckout($input: DraftOrderInput!) { draftOrderCalculate(input: $input) {
      calculatedDraftOrder { ${fields} lineItems { ${lineFields} } } userErrors { message }
    } }`, { input: input(checkout) });
  const draft = draftOrderCalculate.calculatedDraftOrder;
  if (!draft || draftOrderCalculate.userErrors.length) throw new Error("Gift calculation failed");
  verify(draft, draft.lineItems, checkout, quote);
}

export async function createGiftCheckout(checkout: GiftCheckout, quote: CartQuote) {
  const { draftOrderCreate } = await adminGraphQL<{ draftOrderCreate: { draftOrder: CreatedDraft | null; userErrors: { message: string }[] } }>(
    `mutation CreateGiftCheckout($input: DraftOrderInput!) { draftOrderCreate(input: $input) {
      draftOrder { id invoiceUrl ${fields} lineItems(first: 50) { nodes { ${lineFields} } } } userErrors { message }
    } }`, { input: input(checkout) });
  const draft = draftOrderCreate.draftOrder;
  if (!draft || draftOrderCreate.userErrors.length) throw new Error("Gift checkout failed");
  verify(draft, draft.lineItems.nodes, checkout, quote);
  if (new URL(draft.invoiceUrl).protocol !== "https:") throw new Error("Invalid gift checkout URL");
  return { id: draft.id, invoiceUrl: draft.invoiceUrl };
}
