import "server-only";
import { createHash } from "node:crypto";
import { cache } from "react";
import { managedBundleProducts } from "@/lib/admin/bundle-catalog";
import { applyAdminProducts } from "@/lib/admin/commerce";
import { visibleQuantityOffers } from "@/lib/admin/models";
import { readAdminStore } from "@/lib/admin/storage";
import { selectSeed, type CatalogSelector } from "@/lib/catalog-seeds";
import { brandDirectory, makeView } from "@/lib/catalog-view";
import { packCatalog, type CatalogWire } from "@/lib/catalog-wire";
import { kitCartProducts } from "@/lib/kits";
import { setCartProducts } from "@/lib/product-sets";
import { loadStorefrontCatalog } from "@/lib/shopify/storefront-catalog";
import { markStorefrontPromotions, storefrontOfferSettings } from "@/lib/storefront-offers";

/** Every product the storefront sells, with admin settings, bundles and promotions applied. */
export const loadStorefront = cache(async () => {
  const [catalog, admin] = await Promise.all([loadStorefrontCatalog(), readAdminStore()]);
  const bundleProducts = await managedBundleProducts(catalog.products, admin.bundles, visibleQuantityOffers(admin));
  const products = markStorefrontPromotions(
    [...applyAdminProducts(catalog.products, admin), ...bundleProducts, ...setCartProducts(catalog.products, admin.sets),
      ...kitCartProducts(catalog.products, admin.kits)],
    storefrontOfferSettings(admin),
  );
  const directory = brandDirectory(products);
  return {
    admin, categories: catalog.categories, products, directory,
    view: makeView(catalog.categories, products, { colorMappings: admin.colorMappings, directory }),
  };
});

/** The complete catalog as sent to the browser, and a version that changes whenever its content does. */
export const storefrontCatalogBody = cache(async () => {
  const { categories, products } = await loadStorefront();
  const body = JSON.stringify(packCatalog({ categories, products }));
  return { body, version: createHash("sha256").update(body).digest("base64url").slice(0, 22) };
});

/** The products one page renders. Admin pages receive the complete catalog. */
export async function catalogSeed(select: CatalogSelector | "all"): Promise<CatalogWire> {
  const { products, view } = await loadStorefront();
  return packCatalog({ categories: [], products: select === "all" ? products : selectSeed(view, products, select) });
}
