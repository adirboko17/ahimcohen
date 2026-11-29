import type { Metadata } from "next";
import { QuantityOffersView } from "@/components/QuantityOffersView";
import { featuredQuantityBundles, publishedQuantityOffers, visibleQuantityOffers } from "@/lib/admin/models";
import { readAdminStore } from "@/lib/admin/storage";
import { CatalogSeed } from "@/lib/catalog-context";
import { catalogSelectors } from "@/lib/catalog-seeds";
import { catalogSeed } from "@/lib/storefront-catalog-data";
import { storefrontCanonical } from "@/lib/storefront-seo";

export const metadata: Metadata = {
  title: "מבצעי כמות",
  description: "כל מבצעי הכמות של האחים כהן - ביגוד עבודה, מארזים וציוד לעסקים ולצוותים.",
  alternates: storefrontCanonical("/quantity-offers"),
};

export default async function Page() {
  const admin = await readAdminStore();
  const settings = { managedOffers: publishedQuantityOffers(visibleQuantityOffers(admin)), featuredBundles: featuredQuantityBundles(admin.bundles) };
  return <CatalogSeed catalog={await catalogSeed(catalogSelectors.offers(settings))}>
    <QuantityOffersView {...settings} />
  </CatalogSeed>;
}
