import "server-only";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { adminGraphQL } from "@/lib/shopify/admin-bundles";

export type PromotionTarget =
  | { scope: "all"; label: string }
  | { scope: "product"; label: string; productId: string }
  | { scope: "category"; label: string; path: string; collectionIds: string[] };

export const legacyBundleTag = "ahimdiscountbundle";
export const ownDiscountTag = "ahim-own-discount";
const collectionPrefix = "ahim-promotion-eligibility-";
const collectionHandlePattern = /^ahim-promotion-eligibility-[a-f0-9]{24}$/;
const metafield = { namespace: "ahim_admin", key: "promotion_eligibility" };
const collectionFields = `id handle title metadata:metafield(namespace:"${metafield.namespace}",key:"${metafield.key}") { jsonValue }`;

type Result = { userErrors: { message: string }[] };
type Collection = {
  id: string; handle: string; title?: string;
  metadata: { jsonValue: { signature?: string; path?: string; scope?: string; productId?: string } } | null;
};
type Product = { id: string; tags: string[] };
type ProductPage = { nodes: Product[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
const productFields = "nodes { id tags } pageInfo { hasNextPage endCursor }";

export class PromotionEligibilityError extends Error {}

function check(result: Result) {
  if (result.userErrors.length) {
    throw new PromotionEligibilityError(result.userErrors.map(error => error.message).join(" · "));
  }
}

function digest(input: string) {
  return createHash("sha256").update(input).digest("hex").slice(0, 24);
}

export function categoryEligibilityTag(path: string) {
  return `ahimdiscountcategory${digest(path)}`;
}

async function readProducts(fetch: (after: string | null) => Promise<ProductPage>) {
  const products = new Map<string, Product>();
  let after: string | null = null;
  for (;;) {
    const page = await fetch(after);
    for (const node of page.nodes) products.set(node.id, node);
    if (!page.pageInfo.hasNextPage) return products;
    if (!page.pageInfo.endCursor || page.pageInfo.endCursor === after) {
      throw new PromotionEligibilityError("Shopify לא השלימה את קריאת מוצרי הקטגוריה. נסו שוב.");
    }
    after = page.pageInfo.endCursor;
  }
}

export async function updatePromotionTags(ids: string[], tag: string, operation: "tagsAdd" | "tagsRemove") {
  const batchSize = 20;
  for (let offset = 0; offset < ids.length; offset += batchSize) {
    const startedAt = Date.now();
    const batch = ids.slice(offset, offset + batchSize);
    const types = batch.map((_, index) => `$id${index}: ID!`).join(", ");
    const fields = batch.map((_, index) => `p${index}: ${operation}(id: $id${index}, tags: $tags) { node { id } userErrors { message } }`);
    const variables = Object.fromEntries(batch.map((id, index) => [`id${index}`, id]));
    const result = await adminGraphQL<Record<string, Result & { node: { id: string } | null }>>(
      `mutation SetPromotionTags($tags: [String!]!, ${types}) { ${fields.join(" ")} }`, { ...variables, tags: [tag] });
    for (const [index, id] of batch.entries()) {
      const row = result[`p${index}`];
      check(row);
      if (row.node?.id !== id) throw new PromotionEligibilityError("Shopify לא אישרה את עדכון המוצר במבצע.");
    }
    // Include the returned fields in the budget for Basic's 100 points per second.
    if (offset + batchSize < ids.length) await delay(Math.max(0, 2400 - (Date.now() - startedAt)));
  }
}

export async function syncTaggedProducts(tag: string, ids: string[]) {
  const wanted = new Set(ids);
  const tagged = await readProducts(async after => {
    const response = await adminGraphQL<{ products: ProductPage }>(
      `query TaggedPromotionProducts($query: String!, $after: String) {
        products(first: 250, after: $after, query: $query) { ${productFields} }
      }`, { query: `tag:${tag}`, after });
    return response.products;
  });
  const present = [...tagged.values()].filter(product => product.tags.includes(tag));
  const known = new Set(present.map(product => product.id));
  await updatePromotionTags(present.filter(product => !wanted.has(product.id)).map(product => product.id), tag, "tagsRemove");
  await updatePromotionTags(ids.filter(id => !known.has(id)), tag, "tagsAdd");
}

export async function syncPromotionCategory(path: string, collectionIds: string[]) {
  const tag = categoryEligibilityTag(path);
  const current = new Map<string, Product>();
  for (const id of collectionIds) {
    const members = await readProducts(async after => {
      const { collection } = await adminGraphQL<{ collection: { products: ProductPage } | null }>(
        `query PromotionCategoryProducts($id: ID!, $after: String) {
          collection(id: $id) { products(first: 250, after: $after) { ${productFields} } }
        }`, { id, after });
      if (!collection) throw new PromotionEligibilityError("אחד האוספים בקטגוריה השתנה. בחרו את הקטגוריה מחדש.");
      return collection.products;
    });
    for (const [id, product] of members) current.set(id, product);
  }
  const tagged = await readProducts(async after => {
    const response = await adminGraphQL<{ products: ProductPage }>(
      `query TaggedPromotionProducts($query: String!, $after: String) {
        products(first: 250, after: $after, query: $query) { ${productFields} }
      }`, { query: `tag:${tag}`, after });
    return response.products;
  });
  const removed = [...tagged.values()].filter(product => product.tags.includes(tag) && !current.has(product.id));
  const added = [...current.values()].filter(product => !product.tags.includes(tag));
  await updatePromotionTags(removed.map(product => product.id), tag, "tagsRemove");
  await updatePromotionTags(added.map(product => product.id), tag, "tagsAdd");
}

export async function findPromotionEligibility(handle: string) {
  if (!collectionHandlePattern.test(handle)) return null;
  const { collectionByIdentifier } = await adminGraphQL<{ collectionByIdentifier: Collection | null }>(
    `query PromotionEligibility($identifier: CollectionIdentifierInput!) {
      collectionByIdentifier(identifier: $identifier) { ${collectionFields} }
    }`, { identifier: { handle } });
  return collectionByIdentifier;
}

export async function ensurePromotionEligibility(target: PromotionTarget, excludeBundles: boolean, excludeSale: boolean, excludeOwned = false) {
  const scopeKey = target.scope === "product" ? target.productId : target.scope === "category" ? target.path : "";
  const signature = digest(JSON.stringify([target.scope, scopeKey, excludeBundles, excludeSale, excludeOwned]));
  const handle = collectionPrefix + signature;
  const existing = await findPromotionEligibility(handle);
  if (existing && existing.metadata?.jsonValue.signature !== signature) {
    throw new PromotionEligibilityError("השם השמור לאוסף המבצע כבר נמצא בשימוש ב־Shopify.");
  }
  const scopeTag = target.scope === "category" ? categoryEligibilityTag(target.path)
    : target.scope === "product" ? `ahimdiscountproduct${digest(target.productId)}` : undefined;
  if (target.scope === "category") await syncPromotionCategory(target.path, target.collectionIds);
  if (target.scope === "product") await updatePromotionTags([target.productId], scopeTag!, "tagsAdd");
  if (existing) return existing;

  const conditions = [
    { productStatus: { relation: "EQUALS", values: ["ACTIVE", "UNLISTED"], matchType: "ANY" } },
    ...(scopeTag ? [{ productTag: { relation: "TAGGED_WITH", values: [scopeTag], matchType: "ANY" } }] : []),
    ...(excludeBundles ? ["bundle", legacyBundleTag].map(value =>
      ({ productTag: { relation: "NOT_TAGGED_WITH", values: [value], matchType: "ANY" } })) : []),
    ...(excludeSale ? [{ variantCompareAtPrice: { relation: "IS_NOT_SET" } }] : []),
    ...(excludeOwned ? [{ productTag: { relation: "NOT_TAGGED_WITH", values: [ownDiscountTag], matchType: "ANY" } }] : []),
  ];
  const input = {
    handle,
    title: `זכאות למבצע · ${target.label}`.slice(0, 255),
    sources: [{
      source: {
        title: "פריטים זכאים",
        targetType: excludeSale ? "VARIANTS" : "PRODUCTS",
        inclusion: { matchType: "ALL", conditions },
      },
    }],
    metafields: [{
      ...metafield, type: "json",
      value: JSON.stringify({
        signature, scope: target.scope,
        ...(target.scope === "category" && { path: target.path }),
        ...(target.scope === "product" && { productId: target.productId }),
      }),
    }],
  };
  const { collectionCreate } = await adminGraphQL<{ collectionCreate: Result & { collection: Collection | null } }>(
    `mutation CreatePromotionEligibility($collection: CollectionCreateInput!) {
      collectionCreate(collection: $collection) { collection { ${collectionFields} } userErrors { message } }
    }`, { collection: input });
  check(collectionCreate);
  if (collectionCreate.collection?.handle !== handle || collectionCreate.collection.metadata?.jsonValue.signature !== signature) {
    throw new PromotionEligibilityError("Shopify לא אישרה את יצירת אוסף הזכאות של המבצע.");
  }
  return collectionCreate.collection;
}
