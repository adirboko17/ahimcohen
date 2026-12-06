import "server-only";
import { randomUUID } from "node:crypto";
import { cache } from "react";
import { revalidateTag, unstable_cache } from "next/cache";
import { shopDomain } from "@/lib/shopify/config";
import { adminDatabase, adminRequest, previewAdminDatabase } from "./database";
import { DEFAULT_HERO, type AdminStore } from "./models";

const settingsPath = "/rest/v1/ahim_admin_settings";
const previewFields = ["categoryPlacements", "categoryAdjustments", "bundles", "offers", "hiddenQuantityOffers", "businessQuoteProductIds", "faceDecisions", "kits", "cartRewards"] as const;
type PreviewSettings = Pick<AdminStore, typeof previewFields[number]>;
const initial = (): AdminStore => ({
  sets: [],
  bundles: [], kits: [], offers: [], hiddenQuantityOffers: [], labels: [], reviews: [], links: [], sales: [], heroes: [DEFAULT_HERO], activeHero: DEFAULT_HERO.id,
});

const adminStoreTag = "admin-store";

// Every write goes through changeAdminStore, which expires this tag after saving.
const readSavedSettings = unstable_cache(async (shop: string) => {
  const response = await adminRequest(settingsPath, {}, { shop_domain: "eq." + shop, select: "settings" });
  const [row] = await response.json() as { settings: Partial<AdminStore> }[];
  return row?.settings ?? null;
}, ["admin-store-v1"], { revalidate: 60, tags: [adminStoreTag] });

export const readAdminStore = cache(async (): Promise<AdminStore> => {
  const db = adminDatabase();
  if (!db) {
    const preview = await previewAdminDatabase();
    if (!preview) return initial();
    // Only read settings consumed by the storefront in an isolated preview.
    const response = await adminRequest(settingsPath, {}, {
      shop_domain: "eq." + shopDomain(),
      select: previewFields.map(field => `${field}:settings->${field}`).join(","),
    }, preview);
    const [settings] = await response.json() as Partial<PreviewSettings>[];
    return {
      ...initial(),
      faceDecisions: settings?.faceDecisions ?? {},
      categoryPlacements: settings?.categoryPlacements ?? [],
      categoryAdjustments: settings?.categoryAdjustments ?? {},
      bundles: settings?.bundles ?? [],
      kits: settings?.kits ?? [],
      cartRewards: settings?.cartRewards,
      offers: settings?.offers ?? [],
      hiddenQuantityOffers: settings?.hiddenQuantityOffers ?? [],
      businessQuoteProductIds: settings?.businessQuoteProductIds ?? undefined,
    };
  }
  return { ...initial(), ...await readSavedSettings(shopDomain()) };
});

export class AdminEditBusy extends Error {}

export async function changeAdminStore(change: (store: AdminStore) => void | Promise<void>) {
  const shop = shopDomain();
  const token = randomUUID();
  const claim = await adminRequest("/rest/v1/rpc/ahim_begin_admin_edit", {
    method: "POST", body: JSON.stringify({ shop, token }),
  });
  const [settings] = await claim.json() as Partial<AdminStore>[];
  if (!settings) throw new AdminEditBusy("מתבצעת שמירה נוספת. נסו שוב בעוד רגע.");
  const filter = { shop_domain: "eq." + shop, writer: "eq." + token, select: "shop_domain" };
  const release = { writer: null, lease_until: null };
  try {
    const store = { ...initial(), ...settings };
    await change(store);
    const saved = await adminRequest(settingsPath, {
      method: "PATCH", headers: { Prefer: "return=representation" },
      body: JSON.stringify({ settings: store, ...release }),
    }, filter);
    if (!(await saved.json()).length) throw new Error("Admin edit expired");
  } catch (error) {
    await adminRequest(settingsPath, { method: "PATCH", body: JSON.stringify(release) }, filter).catch(() => {});
    throw error;
  }
  revalidateTag(adminStoreTag);
}

export function upsert<T extends { id: string }>(items: T[], value: T) {
  const index = items.findIndex((item) => item.id === value.id);
  if (index < 0) items.unshift(value);
  else items[index] = value;
}
