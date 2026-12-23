import "server-only";
import { setTimeout as wait } from "node:timers/promises";
import { adminGraphQL } from "@/lib/shopify/admin-bundles";

const lease = { namespace: "$app:ahim-catalog", key: "price_edit_until", type: "number_integer" };
const indexDelayMs = 60_000;
const checkIntervalMs = 4_000;
const checkDeadlineMs = 108_000;

export class SalePriceGuardError extends Error {}

type Lease = { value: string; compareDigest: string };
type EligiblePage = {
  nodes: { id: string }[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
};
type ProductEligibility = {
  collection: { id: string } | null;
  product: { inCollection: boolean; eligible: EligiblePage | null } | null;
};

async function setLease(ownerId: string, compareDigest: string | null, value: string) {
  const { metafieldsSet } = await adminGraphQL<{
    metafieldsSet: { metafields: Lease[] | null; userErrors: { code: string }[] };
  }>(`mutation SetPriceEditLease($inputs: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $inputs) { metafields { value compareDigest } userErrors { code } }
  }`, { inputs: [{ ...lease, ownerId, value, compareDigest }] });
  if (metafieldsSet.userErrors.some(error => error.code === "STALE_OBJECT" || error.code === "INVALID_COMPARE_DIGEST")) return null;
  const granted = metafieldsSet.metafields?.[0];
  if (!granted || granted.value !== value) throw new Error("Shopify did not confirm the product price edit lease");
  return granted;
}

export async function withProductPriceEdit<T>(id: string, edit: () => Promise<T>) {
  const { product } = await adminGraphQL<{ product: { lease: Lease | null } | null }>(
    `query PriceEditLease($id: ID!) {
      product(id: $id) { lease: metafield(namespace: "${lease.namespace}", key: "${lease.key}") { value compareDigest } }
    }`, { id });
  const locked = () => new SalePriceGuardError("מחיר המוצר כבר בעדכון. המתינו לסיום השמירה ונסו שוב.");
  if (!product || Number(product.lease?.value) > Date.now()) throw locked();
  const granted = await setLease(id, product.lease?.compareDigest ?? null, String(Date.now() + 200_000));
  if (!granted) throw locked();
  try {
    return await edit();
  } finally {
    await setLease(id, granted.compareDigest, "0").catch(error => console.error("Could not release product price edit lease", error));
  }
}

async function hasEligibleVariant(productId: string, collectionId: string, variants: Set<string>) {
  let after: string | null = null;
  for (;;) {
    const result: ProductEligibility = await adminGraphQL<ProductEligibility>(
      `query SalePriceEligibility($product: ID!, $collection: ID!, $after: String) {
      collection(id: $collection) { id }
      product(id: $product) {
        inCollection(id: $collection)
        eligible: variantsInCollection(collectionId: $collection, first: 100, after: $after) {
          nodes { id } pageInfo { hasNextPage endCursor }
        }
      }
    }`, { product: productId, collection: collectionId, after });
    if (!result.product || result.collection?.id !== collectionId) {
      throw new SalePriceGuardError("לא ניתן לאמת את המוצר ואוסף ההנחה ב־Shopify. מחיר המבצע לא הוחל.");
    }
    const { eligible: page } = result.product;
    // Shopify can return null for product-scoped membership. Require a negative
    // product membership check before treating that as a confirmed exclusion.
    if (!page) return result.product.inCollection !== false;
    if (page.nodes.some(node => variants.has(node.id))) return true;
    if (!page.pageInfo.hasNextPage) return false;
    if (!page.pageInfo.endCursor || page.pageInfo.endCursor === after) throw new Error("Shopify did not return all eligible variations");
    after = page.pageInfo.endCursor;
  }
}

export async function waitForSaleExclusion(productId: string, collectionIds: string[], variantIds: string[], allowIndexTime: boolean) {
  const variants = new Set(variantIds);
  const deadline = Date.now() + checkDeadlineMs;
  // Checkout can continue using old collection membership while Shopify updates its indexes.
  if (allowIndexTime) await wait(indexDelayMs);
  while (Date.now() < deadline) {
    let eligible = false;
    for (const id of collectionIds) {
      if (Date.now() >= deadline) break;
      if (await hasEligibleVariant(productId, id, variants)) {
        eligible = true;
        break;
      }
    }
    if (Date.now() >= deadline) break;
    if (!eligible) return;
    await wait(checkIntervalMs);
  }
  throw new SalePriceGuardError("Shopify עדיין מעדכנת את הזכאות להנחות. מחיר המבצע לא הוחל. נסו שוב.");
}
