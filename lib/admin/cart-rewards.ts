import "server-only";
import { randomUUID } from "node:crypto";
import { adminGraphQL } from "@/lib/shopify/admin-bundles";
import { loadShopCatalog } from "@/lib/shopify/load-catalog";
import type { CartLineDraft } from "@/lib/shopify/types";
import type { Product } from "@/lib/catalog";
import {
  CART_GIFT_ATTRIBUTE, CART_GIFT_ID_ATTRIBUTE, CART_GIFT_PRODUCT_TAG, MAX_REWARD_TIERS, discountLabel, emptyCartRewards,
  type CartDiscountTier, type CartGiftTier, type CartRewards,
} from "@/lib/cart-rewards";
import { syncTaggedProducts } from "./promotion-eligibility";
import { changeAdminStore, readAdminStore } from "./storage";

const rewardTag = "ahim-cart-reward";
const promotionTag = "ahim-admin-promotion";
const eligibleHandle = "ahim-cart-reward-eligible";
// Shopify updates collection membership and product tags asynchronously.
const giftIndexDelayMs = 60_000;
const rowId = /^[A-Za-z0-9-]{1,40}$/;
const money = /^\d{1,6}(?:\.\d{1,2})?$/;

export class InvalidCartRewards extends Error {}

type Result = { userErrors: { field?: string[] | null; message: string }[] };
type Combination = { productDiscounts: boolean; orderDiscounts: boolean; shippingDiscounts: boolean };

function check(result: Result) {
  if (result.userErrors.length) throw new InvalidCartRewards(result.userErrors.map(error => error.message).join(" · "));
}

const numericId = (id: string) => id.split("/").at(-1) ?? "";
const shekels = (value: number) => value.toLocaleString("he-IL", { maximumFractionDigits: 2 });

function text(form: FormData, key: string, limit: number) {
  const value = form.get(key);
  if (value !== null && (typeof value !== "string" || value.length > limit)) throw new InvalidCartRewards("בדקו את הפרטים שהוזנו.");
  return (value ?? "").trim();
}

function amount(form: FormData, key: string, label: string) {
  const value = text(form, key, 12);
  if (!money.test(value) || Number(value) <= 0) throw new InvalidCartRewards(`הזינו ${label} חיובי, עד שתי ספרות אחרי הנקודה.`);
  return Number(value);
}

function rows(form: FormData, key: string) {
  const ids = form.getAll(key);
  if (ids.some(id => typeof id !== "string" || !rowId.test(id)) || new Set(ids).size !== ids.length) {
    throw new InvalidCartRewards("רעננו את הדף ונסו שוב.");
  }
  if (ids.length > MAX_REWARD_TIERS) throw new InvalidCartRewards(`אפשר להגדיר עד ${MAX_REWARD_TIERS} מדרגות בכל סוג מבצע.`);
  return ids as string[];
}

export function readCartRewardsForm(form: FormData, products: Product[]): CartRewards {
  const unit = form.get("discountUnit") === "percent" ? "percent" as const : "fixed" as const;
  const discountTiers: CartDiscountTier[] = rows(form, "discountRow").map(id => ({
    id,
    threshold: amount(form, `discountThreshold:${id}`, "סכום סל"),
    amount: amount(form, `discountAmount:${id}`, unit === "percent" ? "אחוז הנחה" : "סכום הנחה"),
  })).sort((a, b) => a.threshold - b.threshold);
  discountTiers.forEach((tier, index) => {
    const previous = discountTiers[index - 1];
    if (unit === "percent" && tier.amount >= 100) throw new InvalidCartRewards("אחוז ההנחה צריך להיות קטן מ־100.");
    if (unit === "fixed" && tier.amount >= tier.threshold) throw new InvalidCartRewards(`ההנחה בסל של ${shekels(tier.threshold)} ₪ צריכה להיות קטנה מסכום הסל.`);
    if (previous?.threshold === tier.threshold) throw new InvalidCartRewards("לכל מדרגת הנחה צריך סכום סל אחר.");
    if (previous && tier.amount <= previous.amount) throw new InvalidCartRewards("מדרגה עם סל גבוה יותר צריכה לתת הנחה גדולה יותר.");
  });
  const discountsActive = form.get("discountsActive") === "on";
  if (discountsActive && !discountTiers.length) throw new InvalidCartRewards("הוסיפו לפחות מדרגת הנחה אחת או כבו את מבצעי ההנחה.");

  const byId = new Map(products.map(product => [product.id, product]));
  const giftTiers: CartGiftTier[] = rows(form, "giftRow").map(id => {
    const threshold = amount(form, `giftThreshold:${id}`, "סכום סל");
    const title = text(form, `giftTitle:${id}`, 60);
    if (form.get(`giftKind:${id}`) === "shipping") return { id, threshold, kind: "shipping" as const, title: title || "משלוח חינם" };
    const product = byId.get(text(form, `giftProduct:${id}`, 255));
    if (!product?.shopifyProductId || product.bundleSourceId || product.setContents || product.kitItems) {
      throw new InvalidCartRewards(`בחרו מוצר מתנה מהקטלוג למדרגה של ${shekels(threshold)} ₪.`);
    }
    if (!product.choices?.some(choice => choice.available)) throw new InvalidCartRewards(`אין כרגע מלאי זמין של ${product.name}.`);
    return { id, threshold, kind: "product" as const, title: title || product.name, productId: product.id, shopifyProductId: product.shopifyProductId };
  }).sort((a, b) => a.threshold - b.threshold);
  if (giftTiers.filter(gift => gift.kind === "shipping").length > 1) throw new InvalidCartRewards("אפשר להגדיר משלוח חינם רק במדרגה אחת.");
  const giftsActive = form.get("giftsActive") === "on";
  if (giftsActive && !giftTiers.length) throw new InvalidCartRewards("הוסיפו לפחות מדרגת מתנה אחת או כבו את מבצעי המתנה.");

  return {
    discounts: { active: discountsActive, unit, combineWithCoupons: form.get("combineWithCoupons") === "on", tiers: discountTiers },
    gifts: { active: giftsActive, tiers: giftTiers },
  };
}

type ManagedReward = { id: string; discount: { __typename: string; status: string; tags: string[] } };

async function managedRewardDiscounts() {
  const nodes: ManagedReward[] = [];
  let after: string | null = null;
  for (;;) {
    type Page = { discountNodes: { nodes: ManagedReward[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };
    const { discountNodes }: Page = await adminGraphQL<Page>(`query CartRewardDiscounts($query: String!, $after: String) {
      discountNodes(first: 50, after: $after, query: $query) {
        nodes { id discount { __typename
          ... on DiscountAutomaticBasic { status tags }
          ... on DiscountAutomaticBxgy { status tags }
          ... on DiscountAutomaticFreeShipping { status tags }
          ... on DiscountCodeBasic { status tags }
        } } pageInfo { hasNextPage endCursor }
      }
    }`, { query: `tag:${rewardTag}`, after });
    nodes.push(...discountNodes.nodes.filter(node => node.discount.tags?.includes(rewardTag) && node.discount.status !== "EXPIRED"));
    if (!discountNodes.pageInfo.hasNextPage) return nodes;
    if (!discountNodes.pageInfo.endCursor || discountNodes.pageInfo.endCursor === after) throw new Error("Shopify did not return all cart reward discounts");
    after = discountNodes.pageInfo.endCursor;
  }
}

async function giftEligibility() {
  const { collectionByIdentifier } = await adminGraphQL<{ collectionByIdentifier: { id: string } | null }>(
    `query CartRewardEligibility($identifier: CollectionIdentifierInput!) { collectionByIdentifier(identifier: $identifier) { id } }`,
    { identifier: { handle: eligibleHandle } });
  if (collectionByIdentifier) return collectionByIdentifier.id;
  const { collectionCreate } = await adminGraphQL<{ collectionCreate: Result & { collection: { id: string } | null } }>(
    `mutation CreateCartRewardEligibility($collection: CollectionCreateInput!) {
      collectionCreate(collection: $collection) { collection { id } userErrors { message } }
    }`, { collection: {
      handle: eligibleHandle,
      title: "זכאות למתנה בקנייה",
      sources: [{ source: {
        title: "פריטים שנספרים לסכום הסל",
        targetType: "PRODUCTS",
        inclusion: { matchType: "ALL", conditions: [
          { productStatus: { relation: "EQUALS", values: ["ACTIVE", "UNLISTED"], matchType: "ANY" } },
          { productTag: { relation: "NOT_TAGGED_WITH", values: [CART_GIFT_PRODUCT_TAG], matchType: "ANY" } },
        ] },
      } }],
    } });
  check(collectionCreate);
  if (!collectionCreate.collection) throw new Error("Shopify did not create the cart gift eligibility collection");
  return collectionCreate.collection.id;
}

const mutations = {
  order: ["discountCodeBasicCreate", "basicCodeDiscount", "DiscountCodeBasicInput"],
  gift: ["discountAutomaticBxgyCreate", "automaticBxgyDiscount", "DiscountAutomaticBxgyInput"],
  shipping: ["discountAutomaticFreeShippingCreate", "freeShippingAutomaticDiscount", "DiscountAutomaticFreeShippingInput"],
} as const;

async function createDiscount(type: keyof typeof mutations, discount: Record<string, unknown>) {
  const [mutation, argument, input] = mutations[type];
  const { result } = await adminGraphQL<{ result: Result & { saved: { id: string } | null } }>(`
    mutation CreateCartReward($discount: ${input}!) {
      result: ${mutation}(${argument}: $discount) { saved: ${type === "order" ? "codeDiscountNode" : "automaticDiscountNode"} { id } userErrors { field message } }
    }`, { discount });
  check(result);
  if (!result.saved?.id) throw new Error("Shopify did not confirm the cart reward discount");
  return result.saved.id;
}

async function retireDiscount(node: ManagedReward) {
  const code = node.discount.__typename === "DiscountCodeBasic";
  const mutation = code ? "discountCodeDeactivate" : "discountAutomaticDeactivate";
  const { result } = await adminGraphQL<{ result: Result }>(
    `mutation RetireCartReward($id: ID!) { result: ${mutation}(id: $id) { userErrors { field message } } }`,
    { id: node.id });
  check(result);
}

const everything: Combination = { productDiscounts: true, orderDiscounts: true, shippingDiscounts: true };

type Desired = { tier: { id: string; discountId?: string; signature?: string }; signature: string; create: () => Promise<string> };

function desiredDiscounts(rewards: CartRewards, collectionId: string | null): Desired[] {
  const base = (title: string, delay = 0) => ({
    title, tags: [rewardTag], context: { all: "ALL" }, combinesWith: everything,
    startsAt: new Date(Date.now() + delay).toISOString(),
  });
  const { unit, tiers } = rewards.discounts;
  const discounts = rewards.discounts.active ? tiers.map((tier): Desired => {
    const title = `${discountLabel(unit, tier.amount)} בקנייה מ־${shekels(tier.threshold)} ₪`;
    const value = unit === "percent" ? { percentage: tier.amount / 100 } : { discountAmount: { amount: tier.amount.toFixed(2), appliesOnEachItem: false } };
    return { tier, signature: JSON.stringify(["cart-code", unit, tier.threshold, tier.amount]), create: () => {
      tier.code = `SAL-${tier.threshold}-${randomUUID().slice(0, 8).toUpperCase()}`;
      return createDiscount("order", {
        ...base(title), code: tier.code, combinesWith: { ...everything, orderDiscounts: false },
        minimumRequirement: { subtotal: { greaterThanOrEqualToSubtotal: tier.threshold.toFixed(2) } },
        customerGets: { items: { all: true }, value },
      });
    } };
  }) : [];
  const gifts = rewards.gifts.active ? rewards.gifts.tiers.map((gift): Desired => {
    if (gift.kind === "shipping") {
      const title = `${gift.title} בקנייה מעל ${shekels(gift.threshold)} ₪`;
      return { tier: gift, signature: JSON.stringify(["shipping", gift.threshold, title]), create: () => createDiscount("shipping", {
        ...base(title), destination: { all: true }, appliesOnOneTimePurchase: true,
        minimumRequirement: { subtotal: { greaterThanOrEqualToSubtotal: gift.threshold.toFixed(2) } },
      }) };
    }
    const title = `${gift.title} מתנה בקנייה מעל ${shekels(gift.threshold)} ₪`;
    return { tier: gift, signature: JSON.stringify(["gift", gift.threshold, gift.shopifyProductId, title, collectionId]), create: () => createDiscount("gift", {
      ...base(title, giftIndexDelayMs), usesPerOrderLimit: "1",
      customerBuys: { value: { amount: gift.threshold.toFixed(2) }, items: { collections: { add: [collectionId] } } },
      customerGets: { value: { discountOnQuantity: { quantity: "1", effect: { percentage: 1 } } }, items: { products: { productsToAdd: [gift.shopifyProductId] } } },
    }) };
  }) : [];
  return [...discounts, ...gifts];
}

/** Coupons combine with the cart discount only when the admin allows it. Automatic sale prices always do. */
export async function syncCouponCombinations(combineWithCoupons: boolean) {
  let after: string | null = null;
  for (;;) {
    type Page = { discountNodes: {
      nodes: { id: string; discount: { __typename: string; tags?: string[]; combinesWith?: Combination } }[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    } };
    const { discountNodes }: Page = await adminGraphQL<Page>(`query PromotionCombinations($query: String!, $after: String) {
      discountNodes(first: 50, after: $after, query: $query) {
        nodes { id discount {
          __typename
          ... on DiscountCodeBasic { tags combinesWith { productDiscounts orderDiscounts shippingDiscounts } }
          ... on DiscountAutomaticBasic { tags combinesWith { productDiscounts orderDiscounts shippingDiscounts } }
        } }
        pageInfo { hasNextPage endCursor }
      }
    }`, { query: `tag:${promotionTag}`, after });
    for (const { id, discount } of discountNodes.nodes) {
      if (!discount.combinesWith || !discount.tags?.includes(promotionTag)) continue;
      const code = discount.__typename === "DiscountCodeBasic";
      const wanted = code ? combineWithCoupons : true;
      if (discount.combinesWith.orderDiscounts === wanted) continue;
      const [mutation, argument, input, saved] = code
        ? ["discountCodeBasicUpdate", "basicCodeDiscount", "DiscountCodeBasicInput", "codeDiscountNode"]
        : ["discountAutomaticBasicUpdate", "automaticBasicDiscount", "DiscountAutomaticBasicInput", "automaticDiscountNode"];
      const { result } = await adminGraphQL<{ result: Result }>(`
        mutation SetPromotionCombination($id: ID!, $discount: ${input}!) {
          result: ${mutation}(id: $id, ${argument}: $discount) { saved: ${saved} { id } userErrors { field message } }
        }`, {
        id: `gid://shopify/Discount${code ? "Code" : "Automatic"}Node/${numericId(id)}`,
        discount: { combinesWith: {
          productDiscounts: discount.combinesWith.productDiscounts, orderDiscounts: wanted, shippingDiscounts: discount.combinesWith.shippingDiscounts,
        } },
      });
      check(result);
    }
    if (!discountNodes.pageInfo.hasNextPage) return;
    if (!discountNodes.pageInfo.endCursor || discountNodes.pageInfo.endCursor === after) throw new Error("Shopify did not return all promotions");
    after = discountNodes.pageInfo.endCursor;
  }
}

export async function readCartRewards() {
  return (await readAdminStore()).cartRewards ?? emptyCartRewards();
}

export async function saveCartRewards(form: FormData) {
  const { products } = await loadShopCatalog(true);
  const next = readCartRewardsForm(form, products);
  await changeAdminStore(async store => {
    const previous = store.cartRewards ?? emptyCartRewards();
    const giftProducts = next.gifts.active ? next.gifts.tiers.flatMap(gift => gift.shopifyProductId ? [gift.shopifyProductId] : []) : [];
    await syncTaggedProducts(CART_GIFT_PRODUCT_TAG, [...new Set(giftProducts)]);
    const collectionId = giftProducts.length ? await giftEligibility() : null;
    const existing = new Set((await managedRewardDiscounts()).map(node => node.id));
    const savedTiers = new Map([...previous.discounts.tiers, ...previous.gifts.tiers].map(tier => [tier.id, tier]));
    for (const desired of desiredDiscounts(next, collectionId)) {
      const saved = savedTiers.get(desired.tier.id);
      if (saved?.discountId && existing.has(saved.discountId) && saved.signature === desired.signature) {
        Object.assign(desired.tier, { discountId: saved.discountId }, "code" in saved ? { code: saved.code } : {});
      } else {
        desired.tier.discountId = await desired.create();
      }
      desired.tier.signature = desired.signature;
    }
    store.cartRewards = next;
  });
  // Publish replacements before retiring previous codes. A retry reconciles any
  // leftovers using the currently saved tiers, including after a concurrent save.
  await changeAdminStore(async store => {
    const current = store.cartRewards!;
    const kept = new Set([...current.discounts.tiers, ...current.gifts.tiers].map(tier => tier.discountId));
    for (const node of await managedRewardDiscounts()) {
      if (!kept.has(node.id)) await retireDiscount(node);
    }
    await syncCouponCombinations(current.discounts.active && current.discounts.combineWithCoupons);
  });
}

type GiftLine = { gift: string; pid: string; qty: number; color?: string; size?: string; variantId?: string };

/** Turns a cart gift into a free Shopify line, or null when the gift is no longer offered. */
export async function cartGiftResolver() {
  const [{ cartRewards }, { products }] = await Promise.all([readAdminStore(), loadShopCatalog()]);
  const gifts = new Map((cartRewards?.gifts.active ? cartRewards.gifts.tiers : [])
    .filter(gift => gift.kind === "product").map(gift => [gift.id, gift]));
  const byId = new Map(products.map(product => [product.id, product]));
  return (line: GiftLine): CartLineDraft | null => {
    const gift = gifts.get(line.gift);
    if (!gift || gift.productId !== line.pid || line.qty !== 1) return null;
    const variant = byId.get(line.pid)?.choices?.find(choice => choice.id === line.variantId && choice.available);
    if (!variant) return null;
    return {
      merchandiseId: variant.id, quantity: 1, configurationKey: `gift:${gift.id}`, giftThreshold: gift.threshold,
      attributes: [
        { key: CART_GIFT_ATTRIBUTE, value: gift.title.slice(0, 80) },
        { key: CART_GIFT_ID_ATTRIBUTE, value: gift.id },
        ...(variant.color ? [{ key: "צבע", value: variant.color.slice(0, 80) }] : []),
        ...(variant.size ? [{ key: "מידה", value: variant.size.slice(0, 80) }] : []),
      ],
    };
  };
}
