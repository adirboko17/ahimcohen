import "server-only";
import { cache } from "react";
import { adminGraphQL } from "@/lib/shopify/admin-bundles";
import { loadShopCatalog } from "@/lib/shopify/load-catalog";
import { supplierStorefrontCollections } from "@/lib/suppliers/storefront-collections";
import { ensurePromotionEligibility, findPromotionEligibility, legacyBundleTag, syncPromotionCategory, updatePromotionTags, type PromotionTarget } from "./promotion-eligibility";
import { readAdminStore } from "./storage";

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

type Discount = {
  __typename: string; title: string; status: string; tags: string[]; summary?: string;
  codes?: { nodes: { code: string }[] };
};
type DiscountNode = { id: string; discount: Discount; metafield?: { jsonValue: unknown } | null };
type Result = { userErrors: { field: string[] | null; message: string }[] };
const discountFields = `id
  metafield(namespace: "${namespace}", key: "${key}") { jsonValue }
  discount {
    __typename
    ... on DiscountCodeBasic { title status tags summary codes(first: 1) { nodes { code } } }
    ... on DiscountAutomaticBasic { title status tags summary }
    ... on DiscountCodeApp { title status tags codes(first: 1) { nodes { code } } }
    ... on DiscountAutomaticApp { title status tags }
  }`;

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

async function readDiscounts(query: string, first: number, after: string | null = null) {
  const { discountNodes } = await adminGraphQL<{
    discountNodes: { nodes: DiscountNode[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
  }>(`query AdminPromotions($query: String!, $first: Int!, $after: String) {
    discountNodes(first: $first, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
      nodes { ${discountFields} }
      pageInfo { hasNextPage endCursor }
    }
  }`, { query, first, after });
  return discountNodes;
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
    if (collection) ids.push(collection.id);
  }
  return ids;
}

export async function createPromotion(form: FormData) {
  const submission = field(form, "requestId", 36);
  if (!requestId.test(submission)) throw new InvalidPromotion("רעננו את הטופס ונסו שוב.");
  const title = field(form, "title", 100);
  if (!title) throw new InvalidPromotion("הזינו שם למבצע.");
  const method = form.get("method");
  if (method !== "code" && method !== "automatic") throw new InvalidPromotion("בחרו את סוג המבצע.");
  const code = method === "code" ? field(form, "code", 50).toUpperCase() : undefined;
  if (code !== undefined && !/^[A-Z0-9_-]{2,50}$/.test(code)) {
    throw new InvalidPromotion("הזינו קוד בן 2–50 אותיות באנגלית, ספרות, מקף או קו תחתון.");
  }
  const unit = form.get("unit");
  const input = field(form, "amount", 11);
  const amount = Number(input);
  if ((unit !== "percent" && unit !== "fixed") || !/^\d{1,8}(?:\.\d{1,2})?$/.test(input)
    || amount <= 0 || (unit === "percent" && amount > 100)) {
    throw new InvalidPromotion("הזינו סכום חיובי או אחוז הנחה בין 0.01 ל־100.");
  }
  const excludeBundles = form.get("excludeBundles") === "on";
  const excludeSale = form.get("excludeSale") === "on";
  const restricted = excludeBundles || excludeSale;
  const submissionTag = `ahim-promotion-${submission}`;
  const previous = await readDiscounts(`tag:${submissionTag}`, 1);
  if (previous.nodes.some(node => node.discount.tags?.includes(submissionTag))) return;

  const target = await readTarget(form);
  const tags = [tag, submissionTag];
  const eligibility = restricted ? await prepareEligibility(target, excludeBundles, excludeSale) : null;
  if (eligibility) {
    // Shopify allows up to five tags on an automatic discount.
    const exclusionTag = excludeBundles && excludeSale ? excludeBundlesAndSaleTag
      : excludeBundles ? excludeBundlesTag : excludeSaleTag;
    tags.push(eligibility.handle, exclusionTag);
    if (target.scope === "category") tags.push(categoryScopeTag);
  }
  const common = {
    // Shopify updates variant membership asynchronously after a collection or its scope changes.
    title, tags, startsAt: new Date(Date.now() + (eligibility ? eligibilityIndexDelayMs : 0)).toISOString(),
    context: { all: "ALL" },
    combinesWith: { productDiscounts: true, orderDiscounts: false, shippingDiscounts: true },
    ...(code && { code }),
  };
  const items = eligibility ? { collections: { add: [eligibility.id] } }
    : target.scope === "all" ? { all: true } : target.scope === "product"
    ? { products: { productsToAdd: [target.productId] } } : { collections: { add: target.collectionIds } };
  const value = unit === "percent" ? { percentage: amount / 100 } : { discountAmount: { amount: amount.toFixed(2), appliesOnEachItem: true } };
  await submitPromotion(method, { ...common, customerGets: { items, value } });
}

async function prepareEligibility(target: PromotionTarget, excludeBundles: boolean, excludeSale: boolean) {
  if (excludeBundles) {
    const { bundles } = await readAdminStore();
    const linked = new Set(bundles.flatMap(bundle => bundle.bundleProductId ? [bundle.bundleProductId] : []));
    if (linked.size) {
      const { products } = await loadShopCatalog(true);
      await updatePromotionTags(products.flatMap(product => linked.has(product.id) && product.shopifyProductId ? [product.shopifyProductId] : []),
        legacyBundleTag, "tagsAdd");
    }
  }
  return ensurePromotionEligibility(target, excludeBundles, excludeSale);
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
}

async function readOwnedPromotion(id: string) {
  if (!discountId.test(id)) throw new InvalidPromotion("המבצע שנבחר אינו תקין.");
  const { discountNode: node } = await adminGraphQL<{ discountNode: DiscountNode | null }>(
    `query FindAdminPromotion($id: ID!) { discountNode(id: $id) { ${discountFields} } }`, { id });
  if (!node?.discount.tags?.includes(tag)) throw new InvalidPromotion("המבצע אינו מופיע ברשימת המבצעים שנוצרו כאן.");
  return node;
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
  if (node.discount.status === "EXPIRED") return;
  const code = node.discount.__typename.startsWith("DiscountCode");
  const mutation = code ? "discountCodeDeactivate" : "discountAutomaticDeactivate";
  const saved = code ? "codeDiscountNode" : "automaticDiscountNode";
  const { result } = await adminGraphQL<{ result: Result & { saved: { id: string } | null } }>(
    `mutation EndPromotion($id: ID!) { result: ${mutation}(id: $id) { saved: ${saved} { id } userErrors { field message } } }`,
    { id: `gid://shopify/Discount${code ? "Code" : "Automatic"}Node/${id.split("/").at(-1)}` });
  checkResult(result);
  if (!result.saved) throw new Error("Shopify לא אישרה את סיום המבצע.");
}
