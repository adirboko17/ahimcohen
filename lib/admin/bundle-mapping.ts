import "server-only";
import { createHash } from "node:crypto";
import { cache } from "react";
import { revalidateTag, unstable_cache } from "next/cache";
import { shopDomain } from "@/lib/shopify/config";
import { adminDatabase, previewAdminDatabase } from "./database";
import type { AdminBundle } from "./models";

export type BundleVariantMapping = { tierId: string; sourceVariantId: string; variantId: string; price: number };
export type BundleMapping = {
  source_product_id: string;
  shopify_product_id: string;
  revision: string;
  variants: BundleVariantMapping[];
};

export function bundleRevision(tiers: AdminBundle[]) {
  const ordered = [...tiers].sort((a, b) => a.id.localeCompare(b.id));
  const configuration = ordered.map(({ id, name, items, total, sourceVariantIds }) => [id, name, items, total, [...(sourceVariantIds ?? [])].sort()]);
  return createHash("sha256").update(JSON.stringify(configuration)).digest("hex");
}

function connection(db = adminDatabase()) {
  if (!db) throw new Error("נדרש חיבור Supabase למיפוי וריאציות הבאנדל.");
  const { base, key } = db;
  const endpoint = new URL("/rest/v1/ahim_bundle_mappings", base);
  return { endpoint, headers: { apikey: key, ...(key.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}) } };
}

async function requestBundleMappings(sourceProductId?: string, db?: ReturnType<typeof adminDatabase>): Promise<BundleMapping[]> {
  const { endpoint, headers } = connection(db);
  endpoint.searchParams.set("shop_domain", `eq.${shopDomain()}`);
  if (sourceProductId) endpoint.searchParams.set("source_product_id", `eq.${sourceProductId}`);
  endpoint.searchParams.set("select", "source_product_id,shopify_product_id,revision,variants");
  async function read(signal: AbortSignal): Promise<BundleMapping[]> {
    const response = await fetch(endpoint, { headers, cache: "no-store", signal });
    if (!response.ok) throw new Error(`לא ניתן לקרוא את מיפוי הבאנדלים ב־Supabase (HTTP ${response.status}). בדקו את החיבור והמיגרציה.`);
    return response.json();
  }

  // Retry a timed-out GET once, inside the cache refresh, including timeouts while reading the body.
  const signal = AbortSignal.timeout(4000);
  try {
    return await read(signal);
  } catch (error) {
    if (!signal.aborted) throw error;
    return read(AbortSignal.timeout(2000));
  }
}

export function fetchBundleMappings(sourceProductId?: string) {
  return requestBundleMappings(sourceProductId);
}

let lastMappings: BundleMapping[] | undefined;
const bundleMappingsTag = "bundle-mappings";

const readSavedMappings = unstable_cache((_shop: string) => requestBundleMappings(),
  ["bundle-mappings-v1"], { revalidate: 60, tags: [bundleMappingsTag] });

// A slow Supabase response must not hide packs the storefront already showed.
export const readBundleMappings = cache(async () => {
  try {
    lastMappings = adminDatabase() ? await readSavedMappings(shopDomain()) : await requestBundleMappings(undefined, await previewAdminDatabase());
    return lastMappings;
  } catch (error) {
    if (lastMappings) return lastMappings;
    throw error;
  }
});

export async function saveBundleMapping(mapping: BundleMapping) {
  const { endpoint, headers } = connection();
  const response = await fetch(endpoint, {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(6500),
    headers: { ...headers, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ ...mapping, shop_domain: shopDomain() }),
  });
  if (!response.ok) throw new Error("לא ניתן לשמור את מיפוי הבאנדל ב־Supabase.");
  revalidateTag(bundleMappingsTag);
}
