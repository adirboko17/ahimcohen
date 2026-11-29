import type { Metadata } from "next";
import { QuantityOffersView } from "@/components/QuantityOffersView";
import { readAdminStore } from "@/lib/admin/storage";
import { CatalogSeed } from "@/lib/catalog-context";
import { catalogSelectors } from "@/lib/catalog-seeds";
import { catalogSeed } from "@/lib/storefront-catalog-data";
import { storefrontOfferSettings } from "@/lib/storefront-offers";
import { storefrontCanonical } from "@/lib/storefront-seo";

export const metadata: Metadata = {
  title: "המבצעים שלנו",
  description: "כל המבצעים של האחים כהן, כולל מוצרים במחיר מבצע ומבצעי כמות.",
  alternates: storefrontCanonical("/offers"),
};

export default async function Page() {
  const settings = storefrontOfferSettings(await readAdminStore());
  return <CatalogSeed catalog={await catalogSeed(catalogSelectors.offers(settings))}>
    <QuantityOffersView showProductDiscounts {...settings} />
  </CatalogSeed>;
}
