import type { Metadata } from "next";
import { BusinessView } from "@/components/BusinessView";
import { readAdminStore } from "@/lib/admin/storage";
import { CatalogSeed } from "@/lib/catalog-context";
import { catalogSelectors } from "@/lib/catalog-seeds";
import { catalogSeed } from "@/lib/storefront-catalog-data";
import { storefrontCanonical } from "@/lib/storefront-seo";

export const metadata: Metadata = {
  title: "הזמנות לעסקים",
  description: "הצעת מחיר לבגדי עבודה לצוותים ולעסקים, כולל הדפסת לוגו ורקמה לפי פריטים, כמויות ומידות.",
  alternates: storefrontCanonical("/business"),
};

export default async function Page() {
  const { businessQuoteProductIds } = await readAdminStore();
  return <CatalogSeed catalog={await catalogSeed(catalogSelectors.business(businessQuoteProductIds))}>
    <BusinessView productIds={businessQuoteProductIds} />
  </CatalogSeed>;
}
