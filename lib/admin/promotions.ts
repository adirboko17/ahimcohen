import "server-only";
import { randomUUID } from "node:crypto";
import { cache } from "react";
import { adminGraphQL } from "@/lib/shopify/admin-bundles";
import { loadShopCatalog } from "@/lib/shopify/load-catalog";
import { supplierStorefrontCollections } from "@/lib/suppliers/storefront-collections";
import { ensurePromotionEligibility, findPromotionEligibility, legacyBundleTag, ownDiscountTag, syncPromotionCategory, syncTaggedProducts, updatePromotionTags, type PromotionTarget } from "./promotion-eligibility";
import type { PriceOffer, SaleCampaign } from "./models";
import { productSaleCents } from "./price-offers";
import { readEditableProduct, writeCompareAtSale } from "./edit-product";
import { changeAdminStore, readAdminStore } from "./storage";

const tag = "ahim-admin-promotion";
const namespace = "$app:ahim-promotions";
const key = "configuration";
const excludeBundlesTag = "ahim-exclude-bundles";
const excludeSaleTag = "ahim-exclude-sale-prices";
const excludeBundlesAndSaleTag = "ahim-exclude-bundles-and-sale-prices";
const categoryScopeTag = "ahim-promotion-category";
const eligibilityIndexDelayMs = 60_000;
const discountId = /^gid:\/\/shopify\/Discount(?:Code|Automatic)?Node\/(\d+)$/;
const productId = /^gid:\/\/shopify\/Product\/\d+$/;
const requestId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export class InvalidPromotion extends Error {}

function excludesSale(tags: string[]) {
  return tags.includes(excludeSaleTag) || tags.includes(excludeBundlesAndSaleTag);
}

type DiscountValue = { __typename?: string; percentage?: number; amount?: { amount: string }; appliesOnEachItem?: boolean };
type DiscountItems = {
  __typename?: string; allItems?: boolean;
  products?: { nodes: { id: string }[]; pageInfo?: { hasNextPage: boolean } };
  collections?: { nodes: { id: string; handle: string }[]; pageInfo?: { hasNextPage: boolean } };
};
type Discount = {
  __typename: string; title: string; status: string; tags: string[]; summary?: string;
  codes?: { nodes: { code: string }[] };
  customerGets?: { value: DiscountValue; items: DiscountItems };
};
type DiscountNode = { id: string; discount: Discount; metafield?: { jsonValue: unknown } | null };
type Result = { userErrors: { field: string[] | null; message: string }[] };
type ItemSelection = { all: boolean; products: string[]; collections: { id: string; handle: string }[] };
export type PromotionDraft = {
  id: string; title: string; method: "code" | "automatic"; code: string; unit: "percent" | "fixed"; amount: string;
  scope: "all" | "product" | "category"; productId: string; category: string;
  excludeBundles: boolean; excludeSale: boolean; ended: boolean; showPrice: boolean; showOnOffers: boolean; label: string;
};
const eligibilityHandle = /^ahim-promotion-eligibility-[a-f0-9]{24}$/;
const submissionTag = /^ahim-promotion-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function discountSelection(details: boolean) {
  const gets = details ? `
    customerGets {
      value {
        __typename
        ... on DiscountPercentage { percentage }
        ... on DiscountAmount { amount { amount } appliesOnEachItem }
      }
      items {
        __typename
        ... on AllDiscountItems { allItems }
        ... on DiscountProducts { products(first: 50) { nodes { id } pageInfo { hasNextPage } } }
        ... on DiscountCollections { collections(first: 50) { nodes { id handle } pageInfo { hasNextPage } } }
      }
    }` : "";
  return `id
  metafield(namespace: "${namespace}", key: "${key}") { jsonValue }
  discount {
    __typename
    ... on DiscountCodeBasic { title status tags summary codes(first: 1) { nodes { code } } ${gets} }
    ... on DiscountAutomaticBasic { title status tags summary ${gets} }
    ... on DiscountCodeApp { title status tags codes(first: 1) { nodes { code } } }
    ... on DiscountAutomaticApp { title status tags }
  }`;
}

export const promotionCategories = cache(async () => {
  const collections = await supplierStorefrontCollections();
  const byPath = new Map<string, { label: string; collectionIds: Set<string> }>();
  for (const { id, paths } of collections) {
    for (const { parentId, parent, sub } of paths) {
      for (const label of new Set(["", sub])) {
        const value = JSON.stringify([parentId, label]);
        const option = byPath.get(value) ?? { label: label ? `${parent} / ${label}` : parent, collectionIds: new Set() };
        option.collectionIds.add(id);
        byPath.set(value, option);
      }
    }
  }
  return Array.from(byPath, ([value, option]) => ({ value, label: option.label, collectionIds: [...option.collectionIds] }))
    .sort((a, b) => a.label.localeCompare(b.label, "he"));
});

function field(form: FormData, key: string, limit: number) {
  const value = form.get(key);
  if (typeof value !== "string" || value.length > limit) throw new InvalidPromotion("בדקו את הפרטים שהוזנו.");
  return value.trim();
}

export async function promotionTarget(form: FormData) {
  return readTarget(form);
}

async function readTarget(form: FormData): Promise<PromotionTarget> {
  const scope = form.get("scope");
  if (scope === "all") return { scope, label: "כל האתר" };
  if (scope === "product") {
    const handle = field(form, "productId", 255);
    const { products } = await loadShopCatalog();
    const product = products.find(item => item.id === handle);
    if (!product?.shopifyProductId || !productId.test(product.shopifyProductId)) throw new InvalidPromotion("בחרו מוצר זמין מהקטלוג.");
    return { scope, label: product.name, productId: product.shopifyProductId };
  }
  if (scope === "category") {
    const path = field(form, "category", 300);
    const category = (await promotionCategories()).find(item => item.value === path);
    if (!category) throw new InvalidPromotion("בחרו קטגוריה מהרשימה.");
    return { scope, path, label: category.label, collectionIds: category.collectionIds };
  }
  throw new InvalidPromotion("בחרו איפה המבצע יחול.");
}

function checkResult(result: Result) {
  if (result.userErrors.length) {
    throw new InvalidPromotion(result.userErrors.map(error => error.message).join(" · "));
  }
}

async function readDiscounts(query: string, first: number, after: string | null = null, details = false) {
  const { discountNodes } = await adminGraphQL<{
    discountNodes: { nodes: DiscountNode[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
  }>(`query AdminPromotions($query: String!, $first: Int!, $after: String) {
    discountNodes(first: $first, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
      nodes { ${discountSelection(details)} }
      pageInfo { hasNextPage endCursor }
    }
  }`, { query, first, after });
  return discountNodes;
}

async function ownedAutomaticProductIds(skipId?: string) {
  const ids = new Set<string>();
  let after: string | null = null;
  for (;;) {
    const { nodes, pageInfo } = await readDiscounts(`tag:${tag}`, 50, after, true);
    for (const node of nodes) {
      if (node.id === skipId) continue;
      const { discount } = node;
      if (discount.__typename !== "DiscountAutomaticBasic" || !["ACTIVE", "SCHEDULED"].includes(discount.status) || !discount.tags?.includes(tag)) continue;
      const items = discount.customerGets?.items;
      if (!items || items.allItems || items.__typename === "AllDiscountItems") continue;
      const products = items.products?.nodes ?? [];
      const collections = items.collections?.nodes ?? [];
      if (products.length === 1 && !collections.length && productId.test(products[0].id)) {
        ids.add(products[0].id);
        continue;
      }
      const handle = collections.length === 1 && !products.length ? collections[0].handle : "";
      if (!eligibilityHandle.test(handle)) continue;
      const owned = (await findPromotionEligibility(handle))?.metadata?.jsonValue.productId;
      if (owned && productId.test(owned)) ids.add(owned);
    }
    if (!pageInfo.hasNextPage) break;
    if (!pageInfo.endCursor || pageInfo.endCursor === after) throw new InvalidPromotion("לא הצלחנו לקרוא את כל ההנחות האוטומטיות. נסו שוב.");
    after = pageInfo.endCursor;
  }
  return [...ids];
}

async function syncOwnDiscountTags(skipId?: string, includeIds: string[] = [], noDiscountIds?: string[]) {
  const [{ products }, store] = await Promise.all([loadShopCatalog(), readAdminStore()]);
  const excluded = new Set(noDiscountIds ?? store.noDiscountProductIds ?? []);
  for (const sale of store.saleCampaigns ?? []) if (sale.productEditor) excluded.add(sale.productId);
  const withoutDiscount = products.flatMap(product => excluded.has(product.id) && product.shopifyProductId ? [product.shopifyProductId] : []);
  const shopifyIds = [...new Set([...(await ownedAutomaticProductIds(skipId)), ...includeIds, ...withoutDiscount])];
  await syncTaggedProducts(ownDiscountTag, shopifyIds);
  const wanted = new Set(shopifyIds);
  const catalogIds = products.flatMap(product => product.shopifyProductId && wanted.has(product.shopifyProductId) ? [product.id] : []).sort();
  await changeAdminStore(store => {
    store.automaticDiscountProductIds = catalogIds;
  });
}

export async function readPromotions(after?: string) {
  const { nodes, pageInfo } = await readDiscounts(`tag:${tag}`, 20, after ?? null);
  return { rows: nodes.flatMap(node => {
    const { discount } = node;
    if (!discount.tags?.includes(tag)) return [];
    const config = node.metafield?.jsonValue as { label?: string; amount?: string; unit?: string; excludeBundles?: boolean; excludeSale?: boolean } | undefined;
    const description = config
      ? [config.amount && `${config.amount}${config.unit === "percent" ? "%" : " ₪ ליחידה"}`, config.label].filter(Boolean).join(" · ")
      : discount.summary;
    return [{
      id: node.id, title: discount.title, status: discount.status, code: discount.codes?.nodes[0]?.code, description,
      excludeBundles: config?.excludeBundles === true || discount.tags.includes(excludeBundlesTag) || discount.tags.includes(excludeBundlesAndSaleTag),
      excludeSale: config?.excludeSale === true || excludesSale(discount.tags),
      canRefreshCategory: discount.tags.includes(categoryScopeTag),
    }];
  }), next: pageInfo.hasNextPage ? pageInfo.endCursor : null };
}

export async function saleExclusionCollections() {
  const handles = new Set<string>();
  let after: string | null = null;
  for (;;) {
    const { nodes, pageInfo } = await readDiscounts(`tag:${tag}`, 20, after);
    for (const { discount } of nodes) {
      if (!["ACTIVE", "SCHEDULED"].includes(discount.status) || !discount.tags?.includes(tag) || !excludesSale(discount.tags)) continue;
      const handle = discount.tags.find(value => value.startsWith("ahim-promotion-eligibility-"));
      if (handle) handles.add(handle);
    }
    if (!pageInfo.hasNextPage) break;
    if (!pageInfo.endCursor || pageInfo.endCursor === after) throw new Error("Shopify did not return all discount rules");
    after = pageInfo.endCursor;
  }
  const ids: string[] = [];
  for (const handle of handles) {
    const collection = await findPromotionEligibility(handle);
    if (!collection) throw new InvalidPromotion("לא ניתן לאמת את החרגת מחירי המבצע ב־Shopify.");
    ids.push(collection.id);
  }
  return ids;
}

function readPromotionForm(form: FormData) {
  const title = field(form, "title", 100);
  if (!title) throw new InvalidPromotion("הזינו שם למבצע.");
  const method = form.get("method") === "automatic" ? "automatic" as const : form.get("method") === "code" ? "code" as const : "";
  if (!method) throw new InvalidPromotion("בחרו את סוג המבצע.");
  const code = method === "code" ? field(form, "code", 50).toUpperCase() : undefined;
  if (code !== undefined && !/^[A-Z0-9_-]{2,50}$/.test(code)) {
    throw new InvalidPromotion("הזינו קוד בן 2–50 אותיות באנגלית, ספרות, מקף או קו תחתון.");
  }
  const unit = form.get("unit") === "fixed" ? "fixed" as const : form.get("unit") === "percent" ? "percent" as const : "";
  const input = field(form, "amount", 11);
  const amount = Number(input);
  if (!unit || !/^\d{1,8}(?:\.\d{1,2})?$/.test(input) || amount <= 0 || (unit === "percent" && amount > 100)) {
    throw new InvalidPromotion("הזינו סכום חיובי או אחוז הנחה בין 0.01 ל־100.");
  }
  const excludeBundles = form.get("excludeBundles") === "on";
  const excludeSale = form.get("excludeSale") === "on";
  return { title, method, code, unit, amount, excludeBundles, excludeSale };
}

function discountTags(base: string[], eligibility: { handle: string } | null, target: PromotionTarget, excludeBundles: boolean, excludeSale: boolean) {
  const tags = [...base];
  if (!eligibility) return tags;
  // Shopify allows up to five tags on an automatic discount.
  tags.push(eligibility.handle);
  if (excludeBundles || excludeSale) {
    tags.push(excludeBundles && excludeSale ? excludeBundlesAndSaleTag : excludeBundles ? excludeBundlesTag : excludeSaleTag);
  }
  if (target.scope === "category") tags.push(categoryScopeTag);
  return tags;
}

// Automatic sale prices always combine with the cart discount tiers; coupons only when the admin allows it.
async function combinesWith(method: "code" | "automatic") {
  const { cartRewards } = await readAdminStore();
  const coupons = !!cartRewards?.discounts.active && cartRewards.discounts.combineWithCoupons;
  return { productDiscounts: true, orderDiscounts: method === "automatic" || coupons, shippingDiscounts: true };
}

function discountValue(unit: "percent" | "fixed", amount: number) {
  return unit === "percent" ? { percentage: amount / 100 } : { discountAmount: { amount: amount.toFixed(2), appliesOnEachItem: true } };
}

export async function createPromotion(form: FormData) {
  const submission = field(form, "requestId", 36);
  if (!requestId.test(submission)) throw new InvalidPromotion("רעננו את הטופס ונסו שוב.");
  const offer = readPromotionForm(form);
  const savedTag = `ahim-promotion-${submission}`;
  const previous = await readDiscounts(`tag:${savedTag}`, 1);
  if (previous.nodes.some(node => node.discount.tags?.includes(savedTag))) return;

  const target = await readTarget(form);
  const excludeOwned = target.scope === "all";
  if (excludeOwned) await syncOwnDiscountTags();
  const eligibility = excludeOwned || offer.excludeBundles || offer.excludeSale
    ? await prepareEligibility(target, offer.excludeBundles, offer.excludeSale, excludeOwned) : null;
  const tags = discountTags([tag, savedTag], eligibility, target, offer.excludeBundles, offer.excludeSale);
  const common = {
    // Shopify updates variant membership asynchronously after a collection or its scope changes.
    title: offer.title, tags, startsAt: new Date(Date.now() + (eligibility ? eligibilityIndexDelayMs : 0)).toISOString(),
    context: { all: "ALL" },
    combinesWith: await combinesWith(offer.method),
    ...(offer.code && { code: offer.code }),
  };
  const items = eligibility ? { collections: { add: [eligibility.id] } }
    : target.scope === "all" ? { all: true } : target.scope === "product"
    ? { products: { productsToAdd: [target.productId] } } : { collections: { add: target.collectionIds } };
  const id = await submitPromotion(offer.method, { ...common, customerGets: { items, value: discountValue(offer.unit, offer.amount) } });
  const display = displayedOffer(id, form, offer, target, true);
  if (display) await syncDisplayedOffer(id, display);
  if (offer.method === "automatic" && target.scope === "product") await syncOwnDiscountTags(undefined, [target.productId]);
}

async function prepareEligibility(target: PromotionTarget, excludeBundles: boolean, excludeSale: boolean, excludeOwned: boolean) {
  if (excludeBundles) {
    const { bundles } = await readAdminStore();
    const linked = new Set(bundles.flatMap(bundle => bundle.bundleProductId ? [bundle.bundleProductId] : []));
    if (linked.size) {
      const { products } = await loadShopCatalog(true);
      await updatePromotionTags(products.flatMap(product => linked.has(product.id) && product.shopifyProductId ? [product.shopifyProductId] : []),
        legacyBundleTag, "tagsAdd");
    }
  }
  return ensurePromotionEligibility(target, excludeBundles, excludeSale, excludeOwned);
}

async function submitPromotion(method: "code" | "automatic", discount: Record<string, unknown>) {
  const { mutation, argument, input, saved } = method === "code"
    ? { mutation: "discountCodeBasicCreate", argument: "basicCodeDiscount", input: "DiscountCodeBasicInput", saved: "codeDiscountNode" }
    : { mutation: "discountAutomaticBasicCreate", argument: "automaticBasicDiscount", input: "DiscountAutomaticBasicInput", saved: "automaticDiscountNode" };
  const { result } = await adminGraphQL<{ result: Result & { saved: { id: string } | null } }>(`
    mutation CreateAdminPromotion($discount: ${input}!) {
      result: ${mutation}(${argument}: $discount) { saved: ${saved} { id } userErrors { field message } }
    }`, { discount });
  checkResult(result);
  if (!result.saved?.id) throw new Error("Shopify לא אישרה את יצירת המבצע.");
  return result.saved.id;
}

function displayedOffer(id: string, form: FormData, offer: { method: "code" | "automatic"; code?: string; unit: "percent" | "fixed"; amount: number; excludeBundles: boolean; excludeSale: boolean }, target: PromotionTarget, active: boolean) {
  const showPrice = form.get("showOnProducts") === "on";
  const showOnOffers = form.get("showOnOffers") === "on";
  if (!showPrice && !showOnOffers) return null;
  const labelValue = form.get("offerLabel");
  const label = typeof labelValue === "string" ? labelValue.trim() : "";
  if (label.length > 60) throw new InvalidPromotion("טקסט התווית יכול להכיל עד 60 תווים.");
  if (showPrice && !label) throw new InvalidPromotion("הזינו את טקסט התווית שתופיע על המוצרים.");
  const productId = target.scope === "product" ? field(form, "productId", 255) : "";
  return {
    id, active, unit: offer.unit, amount: offer.amount, scope: target.scope, productId,
    category: target.scope === "category" ? target.path : "",
    excludeBundles: offer.excludeBundles, excludeSale: offer.excludeSale, showPrice, showOnOffers,
    automatic: offer.method === "automatic", ...(offer.code ? { code: offer.code } : {}), label,
  } satisfies PriceOffer;
}

async function syncDisplayedOffer(id: string, offer: PriceOffer | null) {
  await changeAdminStore(store => {
    const offers = (store.priceOffers ?? []).filter(item => item.id !== id);
    store.priceOffers = offer ? [offer, ...offers] : offers;
  });
}

async function submitPromotionUpdate(method: "code" | "automatic", id: string, discount: Record<string, unknown>) {
  const { mutation, argument, input, saved } = method === "code"
    ? { mutation: "discountCodeBasicUpdate", argument: "basicCodeDiscount", input: "DiscountCodeBasicInput", saved: "codeDiscountNode" }
    : { mutation: "discountAutomaticBasicUpdate", argument: "automaticBasicDiscount", input: "DiscountAutomaticBasicInput", saved: "automaticDiscountNode" };
  const { result } = await adminGraphQL<{ result: Result & { saved: { id: string } | null } }>(`
    mutation UpdateAdminPromotion($id: ID!, $discount: ${input}!) {
      result: ${mutation}(id: $id, ${argument}: $discount) { saved: ${saved} { id } userErrors { field message } }
    }`, { id, discount });
  checkResult(result);
  if (!result.saved?.id) throw new Error("Shopify לא אישרה את עדכון המבצע.");
}

function discountNodeId(node: DiscountNode) {
  const code = node.discount.__typename.startsWith("DiscountCode");
  return `gid://shopify/Discount${code ? "Code" : "Automatic"}Node/${node.id.split("/").at(-1)}`;
}

async function readOwnedPromotion(id: string, details = false) {
  if (!discountId.test(id)) throw new InvalidPromotion("המבצע שנבחר אינו תקין.");
  const { discountNode: node } = await adminGraphQL<{ discountNode: DiscountNode | null }>(
    `query FindAdminPromotion($id: ID!) { discountNode(id: $id) { ${discountSelection(details)} } }`, { id });
  if (!node?.discount?.tags?.includes(tag)) throw new InvalidPromotion("המבצע אינו מופיע ברשימת המבצעים שנוצרו כאן.");
  return node;
}

function promotionMethod(discount: Discount) {
  if (discount.__typename === "DiscountCodeBasic") return "code" as const;
  if (discount.__typename === "DiscountAutomaticBasic") return "automatic" as const;
  return undefined;
}

function readSelection(items: DiscountItems | undefined): ItemSelection {
  if (!items || items.products?.pageInfo?.hasNextPage || items.collections?.pageInfo?.hasNextPage) {
    throw new InvalidPromotion("לא הצלחנו לקרוא את כל הפריטים של המבצע.");
  }
  if (items.allItems || items.__typename === "AllDiscountItems") return { all: true, products: [], collections: [] };
  return {
    all: false,
    products: items.products?.nodes.map(node => node.id) ?? [],
    collections: items.collections?.nodes.map(node => ({ id: node.id, handle: node.handle || "" })) ?? [],
  };
}

function sameIds(left: string[], right: string[]) {
  return left.length === right.length && left.every(id => right.includes(id));
}

function collectionIds(items: ItemSelection) {
  return items.collections.map(item => item.id);
}

function itemInput(current: ItemSelection, next: ItemSelection) {
  const currentCollections = collectionIds(current);
  const nextCollections = collectionIds(next);
  if (current.all === next.all && sameIds(current.products, next.products) && sameIds(currentCollections, nextCollections)) return undefined;
  // all replaces the previous product and collection selection, so removals are not sent with it.
  if (next.all) return { all: true };
  const productsToAdd = next.products.filter(id => !current.products.includes(id));
  const productsToRemove = current.products.filter(id => !next.products.includes(id));
  const add = nextCollections.filter(id => !currentCollections.includes(id));
  const remove = currentCollections.filter(id => !nextCollections.includes(id));
  return {
    ...(current.all ? { all: false } : {}),
    ...(productsToAdd.length || productsToRemove.length ? { products: {
      ...(productsToAdd.length ? { productsToAdd } : {}),
      ...(productsToRemove.length ? { productsToRemove } : {}),
    } } : {}),
    ...(add.length || remove.length ? { collections: {
      ...(add.length ? { add } : {}),
      ...(remove.length ? { remove } : {}),
    } } : {}),
  };
}

function amountText(value: DiscountValue) {
  if (typeof value.percentage === "number") {
    const amount = Math.round(value.percentage * 10000) / 100;
    if (amount <= 0 || amount > 100) throw new InvalidPromotion("אחוז ההנחה השמור אינו ניתן לעריכה.");
    return { unit: "percent" as const, amount: String(amount) };
  }
  const fixed = Number(value.amount?.amount);
  if (!Number.isFinite(fixed) || fixed <= 0) throw new InvalidPromotion("סכום ההנחה השמור אינו ניתן לעריכה.");
  return { unit: "fixed" as const, amount: String(Math.round(fixed * 100) / 100) };
}

function matchCategory(ids: string[], categories: { value: string; collectionIds: string[] }[]) {
  const wanted = new Set(ids);
  const matches = categories.filter(category => category.collectionIds.length === wanted.size && category.collectionIds.every(id => wanted.has(id)));
  return matches.sort((a, b) => b.value.length - a.value.length)[0];
}

async function scopeFromEligibility(handle: string, products: { id: string; name: string; shopifyProductId?: string }[]) {
  const collection = await findPromotionEligibility(handle);
  const meta = collection?.metadata?.jsonValue;
  if (!collection || !meta) throw new InvalidPromotion("אוסף הזכאות של המבצע אינו זמין ב־Shopify.");
  if (meta.scope === "product" && typeof meta.productId === "string") {
    const product = products.find(item => item.shopifyProductId === meta.productId);
    if (!product) throw new InvalidPromotion("המוצר של המבצע אינו מופיע בקטלוג.");
    return { scope: "product" as const, productId: product.id, category: "" };
  }
  if (typeof meta.path === "string") return { scope: "category" as const, productId: "", category: meta.path };
  if (meta.scope === "all") return { scope: "all" as const, productId: "", category: "" };
  const label = collection.title?.startsWith("זכאות למבצע · ") ? collection.title.slice("זכאות למבצע · ".length) : "";
  if (label === "כל האתר") return { scope: "all" as const, productId: "", category: "" };
  const named = products.filter(item => item.name === label);
  if (named.length === 1) return { scope: "product" as const, productId: named[0].id, category: "" };
  throw new InvalidPromotion("לא הצלחנו לשחזר על אילו פריטים המבצע חל. אפשר למחוק אותו וליצור אותו מחדש.");
}

async function savedScope(selection: ItemSelection, products: { id: string; name: string; shopifyProductId?: string }[], categories: { value: string; collectionIds: string[] }[]) {
  if (selection.all) return { scope: "all" as const, productId: "", category: "" };
  if (selection.products.length === 1 && !selection.collections.length) {
    const product = products.find(item => item.shopifyProductId === selection.products[0]);
    if (!product) throw new InvalidPromotion("המוצר של המבצע אינו מופיע בקטלוג.");
    return { scope: "product" as const, productId: product.id, category: "" };
  }
  const [only] = selection.collections;
  if (only && selection.collections.length === 1 && !selection.products.length && eligibilityHandle.test(only.handle)) {
    return scopeFromEligibility(only.handle, products);
  }
  const category = !selection.products.length ? matchCategory(collectionIds(selection), categories) : undefined;
  if (!category) throw new InvalidPromotion("לא הצלחנו לשחזר על אילו פריטים המבצע חל. אפשר למחוק אותו וליצור אותו מחדש.");
  return { scope: "category" as const, productId: "", category: category.value };
}

export async function readPromotionDraft(id: string): Promise<PromotionDraft> {
  const node = await readOwnedPromotion(id, true);
  const method = promotionMethod(node.discount);
  if (!method || !node.discount.customerGets) throw new InvalidPromotion("אפשר לערוך רק קופון או הנחה אוטומטית שנוצרו במסך הזה.");
  const [{ products }, categories] = await Promise.all([loadShopCatalog(), promotionCategories()]);
  const saved = await savedScope(readSelection(node.discount.customerGets.items), products, categories);
  if (saved.scope === "category" && !categories.some(category => category.value === saved.category)) {
    throw new InvalidPromotion("הקטגוריה של המבצע כבר לא קיימת. מחקו את המבצע וצרו אותו מחדש.");
  }
  const pricing = amountText(node.discount.customerGets.value);
  const offer = (await readAdminStore()).priceOffers?.find(item => item.id === node.id);
  return {
    id: node.id, title: node.discount.title, method, code: node.discount.codes?.nodes[0]?.code ?? "",
    ...pricing, ...saved,
    excludeBundles: node.discount.tags.includes(excludeBundlesTag) || node.discount.tags.includes(excludeBundlesAndSaleTag),
    excludeSale: excludesSale(node.discount.tags), ended: node.discount.status === "EXPIRED",
    showPrice: offer?.active === true && offer.showPrice, showOnOffers: offer?.showOnOffers === true, label: offer?.label ?? "",
  };
}

function nextSelection(target: PromotionTarget, eligibilityId?: string): ItemSelection {
  if (eligibilityId) return { all: false, products: [], collections: [{ id: eligibilityId, handle: "" }] };
  if (target.scope === "all") return { all: true, products: [], collections: [] };
  if (target.scope === "product") return { all: false, products: [target.productId], collections: [] };
  return { all: false, products: [], collections: target.collectionIds.map(id => ({ id, handle: "" })) };
}

export async function updatePromotion(form: FormData) {
  const node = await readOwnedPromotion(field(form, "id", 120), true);
  const method = promotionMethod(node.discount);
  if (!method || !node.discount.customerGets) throw new InvalidPromotion("אפשר לערוך רק קופון או הנחה אוטומטית שנוצרו במסך הזה.");
  const offer = readPromotionForm(form);
  if (offer.method !== method) throw new InvalidPromotion("אי אפשר להחליף בין קוד קופון להנחה אוטומטית.");
  const target = await readTarget(form);
  const current = readSelection(node.discount.customerGets.items);
  const excludeOwned = target.scope === "all";
  const keepsProductDiscount = offer.method === "automatic" && target.scope === "product" && node.discount.status !== "EXPIRED";
  const ownedIds = keepsProductDiscount ? [target.productId] : [];
  if (excludeOwned || node.discount.__typename === "DiscountAutomaticBasic") {
    await syncOwnDiscountTags(keepsProductDiscount ? undefined : node.id, ownedIds);
  }
  const eligibility = excludeOwned || offer.excludeBundles || offer.excludeSale
    ? await prepareEligibility(target, offer.excludeBundles, offer.excludeSale, excludeOwned) : null;
  const kept = node.discount.tags.find(value => submissionTag.test(value));
  const tags = discountTags([tag, ...(kept ? [kept] : [])], eligibility, target, offer.excludeBundles, offer.excludeSale);
  if (method === "automatic" && tags.length > 5) {
    throw new InvalidPromotion("למבצע האוטומטי יש יותר מדי הגדרות. מחקו אותו וצרו אותו מחדש.");
  }
  const items = itemInput(current, nextSelection(target, eligibility?.id));
  const delay = !!eligibility && node.discount.status !== "EXPIRED" && !current.collections.some(item => item.id === eligibility.id);
  await submitPromotionUpdate(method, discountNodeId(node), {
    title: offer.title, tags, ...(offer.code && { code: offer.code }), combinesWith: await combinesWith(method),
    ...(delay && { startsAt: new Date(Date.now() + eligibilityIndexDelayMs).toISOString() }),
    customerGets: { ...(items && { items }), value: discountValue(offer.unit, offer.amount) },
  });
  await syncDisplayedOffer(node.id, displayedOffer(node.id, form, offer, target, node.discount.status !== "EXPIRED"));
  if (keepsProductDiscount) await syncOwnDiscountTags(undefined, ownedIds);
}

export async function deletePromotion(id: string) {
  const node = await readOwnedPromotion(id);
  if (node.discount.__typename === "DiscountAutomaticBasic") await syncOwnDiscountTags(node.id);
  const code = node.discount.__typename.startsWith("DiscountCode");
  const mutation = code ? "discountCodeDelete" : "discountAutomaticDelete";
  const deleted = code ? "deletedCodeDiscountId" : "deletedAutomaticDiscountId";
  const { result } = await adminGraphQL<{ result: Result & { deleted?: string | null } }>(
    `mutation DeleteAdminPromotion($id: ID!) { result: ${mutation}(id: $id) { deleted: ${deleted} userErrors { field message } } }`,
    { id: discountNodeId(node) });
  checkResult(result);
  if (!result.deleted) throw new Error("Shopify לא אישרה את מחיקת המבצע.");
  await syncDisplayedOffer(id, null).catch(error => console.error("Could not remove the displayed promotion price", error));
}

export async function refreshPromotionCategory(id: string) {
  const { discount } = await readOwnedPromotion(id);
  const handle = discount.tags.find(tag => tag.startsWith("ahim-promotion-eligibility-"));
  if (!handle || !discount.tags.includes(categoryScopeTag) || discount.status === "EXPIRED") {
    throw new InvalidPromotion("אפשר לרענן מוצרים במבצע פעיל שמוגדר לקטגוריה עם החרגות.");
  }
  const eligibility = await findPromotionEligibility(handle);
  const path = eligibility?.metadata?.jsonValue.path;
  if (typeof path !== "string") throw new InvalidPromotion("אוסף הזכאות של המבצע אינו זמין ב־Shopify.");
  const category = (await promotionCategories()).find(option => option.value === path);
  await syncPromotionCategory(path, category?.collectionIds ?? []);
}

export async function endPromotion(id: string) {
  const node = await readOwnedPromotion(id);
  if (node.discount.__typename === "DiscountAutomaticBasic") await syncOwnDiscountTags(node.id);
  if (node.discount.status === "EXPIRED") {
    await changeAdminStore(store => {
      const offer = store.priceOffers?.find(item => item.id === id);
      if (offer) offer.active = false;
    }).catch(error => console.error("Could not hide the ended promotion price", error));
    return;
  }
  const code = node.discount.__typename.startsWith("DiscountCode");
  const mutation = code ? "discountCodeDeactivate" : "discountAutomaticDeactivate";
  const saved = code ? "codeDiscountNode" : "automaticDiscountNode";
  const { result } = await adminGraphQL<{ result: Result & { saved: { id: string } | null } }>(
    `mutation EndPromotion($id: ID!) { result: ${mutation}(id: $id) { saved: ${saved} { id } userErrors { field message } } }`,
    { id: discountNodeId(node) });
  checkResult(result);
  if (!result.saved) throw new Error("Shopify לא אישרה את סיום המבצע.");
  await changeAdminStore(store => {
    const offer = store.priceOffers?.find(item => item.id === id);
    if (offer) offer.active = false;
  }).catch(error => console.error("Could not hide the ended promotion price", error));
}

export type ProductDiscountMode = "site" | "none" | "custom";

async function productDiscounts(shopifyProductId: string) {
  let siteWide: { node: DiscountNode; exclusions: boolean } | undefined;
  const collectionsToCheck = new Set<string>();
  let unsafeSale = false;
  let unsafeExclusion = false;
  const own: DiscountNode[] = [];
  let after: string | null = null;
  for (;;) {
    const { nodes, pageInfo } = await readDiscounts("method:automatic AND (status:active OR status:scheduled)", 50, after, true);
    for (const node of nodes) {
      const { discount } = node;
      if (discount.__typename !== "DiscountAutomaticBasic" || !["ACTIVE", "SCHEDULED"].includes(discount.status)) continue;
      const items = discount.customerGets?.items;
      if (!items) continue;
      if (items.allItems || items.__typename === "AllDiscountItems") {
        siteWide ??= { node, exclusions: false };
        unsafeSale = unsafeExclusion = true;
        continue;
      }
      if (!discount.tags?.includes(tag)) continue;
      const products = items.products?.nodes ?? [];
      const collections = items.collections?.nodes ?? [];
      if (products.length === 1 && !collections.length) {
        if (products[0].id === shopifyProductId) own.push(node);
        continue;
      }
      const handle = collections.length === 1 && !products.length ? collections[0].handle : "";
      if (!eligibilityHandle.test(handle)) continue;
      const collection = await findPromotionEligibility(handle);
      const meta = collection?.metadata?.jsonValue;
      if (!collection || collection.id !== collections[0].id) throw new InvalidPromotion("לא ניתן לאמת את אוסף הזכאות של המבצע.");
      // Older site-wide sales excluded compare-at variants before product tags were supported.
      const legacy = !meta?.scope && !meta?.path && collection.title === "זכאות למבצע · כל האתר";
      if (meta?.scope === "all" || legacy) {
        const exclusions = !legacy;
        siteWide ??= { node, exclusions };
        unsafeExclusion ||= !exclusions;
        unsafeSale ||= !exclusions && !excludesSale(discount.tags);
        collectionsToCheck.add(collection.id);
      } else if (meta?.productId === shopifyProductId) own.push(node);
    }
    if (!pageInfo.hasNextPage) break;
    if (!pageInfo.endCursor || pageInfo.endCursor === after) throw new InvalidPromotion("לא הצלחנו לקרוא את כל ההנחות האוטומטיות. נסו שוב.");
    after = pageInfo.endCursor;
  }
  return { siteWide, own, unsafeSale, unsafeExclusion, collections: [...collectionsToCheck] };
}

async function catalogProduct(handle: string) {
  const { products } = await loadShopCatalog();
  const product = products.find(item => item.id === handle);
  if (!product?.shopifyProductId || !productId.test(product.shopifyProductId)) throw new InvalidPromotion("בחרו מוצר זמין מהקטלוג.");
  return { ...product, shopifyProductId: product.shopifyProductId };
}

function sameDiscount(left: string, right: string) {
  return left.split("/").at(-1) === right.split("/").at(-1);
}

export async function readProductDiscount(handle: string) {
  const product = await catalogProduct(handle);
  const [{ siteWide, own }, store] = await Promise.all([productDiscounts(product.shopifyProductId), readAdminStore()]);
  const [custom] = own;
  const sale = store.saleCampaigns?.find(item => item.productEditor && item.productId === handle);
  const value = (node: DiscountNode): { unit: "percent" | "fixed"; amount: string } =>
    node.discount.customerGets ? amountText(node.discount.customerGets.value) : { unit: "percent", amount: "" };
  const mode: ProductDiscountMode = sale || custom ? "custom" : store.noDiscountProductIds?.includes(handle) ? "none" : "site";
  return {
    mode,
    onOffersPage: store.manualOfferIds?.includes(handle) === true,
    siteWide: siteWide ? { title: siteWide.node.discount.title, exclusions: siteWide.exclusions, ...value(siteWide.node) } : null,
    custom: sale ? { unit: sale.unit, amount: String(sale.amount), label: sale.label } : custom ? {
      ...value(custom),
      label: store.priceOffers?.find(offer => sameDiscount(offer.id, custom.id))?.label ?? "",
    } : null,
  };
}

async function setLegacyDiscount(node: DiscountNode, active: boolean) {
  const mutation = active ? "discountAutomaticActivate" : "discountAutomaticDeactivate";
  type Saved = { id: string; automaticDiscount: { status?: string } };
  const { result } = await adminGraphQL<{ result: Result & { saved: Saved | null } }>(
    `mutation ChangeProductDiscountStatus($id: ID!) {
      result: ${mutation}(id: $id) {
        saved: automaticDiscountNode { id automaticDiscount { ... on DiscountAutomaticBasic { status } } }
        userErrors { field message }
      }
    }`, { id: discountNodeId(node) });
  checkResult(result);
  if (!result.saved || !sameDiscount(result.saved.id, node.id) || (!active && result.saved.automaticDiscount.status !== "EXPIRED")) {
    throw new InvalidPromotion("Shopify לא אישרה את שינוי ההנחה הקודמת.");
  }
}

function samePrice(left: string | null, right: string | null) {
  return left === null || right === null ? left === right : Number(left) === Number(right);
}

function productSalePlan(product: Awaited<ReturnType<typeof readEditableProduct>>, handle: string, amount: number, previous?: SaleCampaign) {
  const originals = new Map(previous?.variants.map(variant => [variant.variantId, variant]));
  const variants: SaleCampaign["variants"] = [];
  const updates: { id: string; price: string; compareAtPrice: string | null }[] = [];
  for (const row of product.variants) {
    const saved = originals.get(row.id);
    // Never undo a manual price edit made after this sale was published.
    const ours = saved && samePrice(saved.writtenPrice, row.price) && samePrice(saved.writtenCompare, row.compareAtPrice);
    if (!amount) {
      if (ours) updates.push({ id: row.id, price: saved.price, compareAtPrice: saved.compareAt });
      continue;
    }
    const price = ours ? saved.price : row.price;
    const compareAt = ours ? saved.compareAt : row.compareAtPrice;
    const regular = Math.max(Number(price), Number(compareAt));
    const cents = Math.round(regular * 100);
    const sale = productSaleCents(regular, amount);
    if (!Number.isSafeInteger(sale) || sale < 0 || sale >= cents) {
      throw new InvalidPromotion("האחוז שהוזן לא מוריד את המחיר של כל הווריאציות. בדקו את המחירים ואת אחוז ההנחה.");
    }
    const writtenPrice = (sale / 100).toFixed(2);
    const writtenCompare = regular.toFixed(2);
    variants.push({ productId: handle, variantId: row.id, price, compareAt, writtenPrice, writtenCompare });
    updates.push({ id: row.id, price: writtenPrice, compareAtPrice: writtenCompare });
  }
  if (amount && !variants.length) throw new InvalidPromotion("לא נמצאו וריאציות לעדכון.");
  return { variants, updates };
}

export async function saveProductDiscount(form: FormData) {
  const handle = field(form, "handle", 255);
  const mode = form.get("mode");
  if (mode !== "site" && mode !== "none" && mode !== "custom") throw new InvalidPromotion("בחרו איזו הנחה תחול על המוצר.");
  const input = mode === "custom" ? field(form, "amount", 11) : "";
  const amount = Number(input);
  if (mode === "custom" && (!/^\d{1,8}(?:\.\d{1,2})?$/.test(input) || amount <= 0 || amount > 100)) {
    throw new InvalidPromotion("הזינו אחוז הנחה בין 0.01 ל־100.");
  }
  const label = mode === "custom" ? (form.has("label") && field(form, "label", 60)) || `${amount}% הנחה` : "";
  const { shopifyProductId: id } = await catalogProduct(handle);
  await changeAdminStore(async store => {
    const [product, discounts] = await Promise.all([readEditableProduct(handle), productDiscounts(id)]);
    if (product.id !== id) throw new InvalidPromotion("המוצר השתנה. בחרו אותו מחדש.");
    if ((mode === "custom" && discounts.unsafeSale) || (mode === "none" && discounts.unsafeExclusion)) {
      throw new InvalidPromotion("לא ניתן לוודא שהמוצר מוחרג מההנחה הכללית. שמרו אותה מחדש במסך קופונים ומבצעים ונסו שוב.");
    }
    const [legacy] = discounts.own;
    if (discounts.own.length > 1 || (legacy && (!legacy.discount.title.startsWith("הנחה מיוחדת · ") ||
      !legacy.discount.tags.some(value => submissionTag.test(value))))) {
      throw new InvalidPromotion("למוצר יש הנחה נפרדת. בדקו אותה במסך קופונים ומבצעים לפני השינוי.");
    }
    const campaigns = store.saleCampaigns ?? [];
    const previous = campaigns.find(item => item.productEditor && item.productId === handle);
    const others = campaigns.filter(item => item !== previous);
    const { variants, updates } = productSalePlan(product, handle, amount, previous);
    const selected = new Set(variants.map(row => row.variantId));
    if (others.some(item => item.variants.some(row => selected.has(row.variantId)))) {
      throw new InvalidPromotion("המוצר משתתף במחיר מבצע אחר. ערכו את המבצע הקיים לפני שמירת הנחה חדשה.");
    }

    const wasExcluded = !!previous || !!legacy || store.noDiscountProductIds?.includes(handle) === true;
    let stopped = false;
    if (mode !== "site") await updatePromotionTags([id], ownDiscountTag, "tagsAdd");
    try {
      if (updates.length || legacy) {
        await writeCompareAtSale(handle, updates, {
          expected: product,
          collections: mode === "custom" ? discounts.collections : [],
          beforePublish: legacy ? async () => {
            await setLegacyDiscount(legacy, false);
            stopped = true;
          } : undefined,
        });
      }
    } catch (error) {
      // Only undo exclusions when Shopify still has the exact pre-edit prices.
      const latest = await readEditableProduct(handle).catch(() => null);
      const before = new Map(product.variants.map(row => [row.id, row]));
      if (latest?.id === id && latest.variants.length === before.size && latest.variants.every(row => {
        const old = before.get(row.id);
        return old && samePrice(row.price, old.price) && samePrice(row.compareAtPrice, old.compareAtPrice);
      })) {
        if (stopped && legacy) await setLegacyDiscount(legacy, true);
        if (!wasExcluded && mode !== "site") await updatePromotionTags([id], ownDiscountTag, "tagsRemove");
      }
      throw error;
    }
    if (mode === "site") await updatePromotionTags([id], ownDiscountTag, "tagsRemove");

    const oldOffer = legacy && store.priceOffers?.find(offer => sameDiscount(offer.id, legacy.id));
    if (legacy) store.priceOffers = (store.priceOffers ?? []).filter(offer => !sameDiscount(offer.id, legacy.id));
    if (mode === "custom") {
      others.unshift({
        id: previous?.id ?? `sale:${randomUUID()}`, requestId: previous?.requestId ?? randomUUID(),
        productEditor: true, title: `הנחה מיוחדת · ${product.title}`.slice(0, 100), unit: "percent", amount,
        scope: "product", productId: handle, category: "", label, variants,
        showOnOffers: previous?.showOnOffers ?? oldOffer?.showOnOffers ?? true,
      });
    }
    store.saleCampaigns = others;
    const none = (store.noDiscountProductIds ?? []).filter(value => value !== handle);
    store.noDiscountProductIds = mode === "none" ? [...none, handle] : none;
    const excluded = (store.automaticDiscountProductIds ?? []).filter(value => value !== handle);
    store.automaticDiscountProductIds = mode === "site" ? excluded : [...excluded, handle];
  });
}
