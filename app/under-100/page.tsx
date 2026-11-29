import type { Metadata } from "next";
import { Under100Listing } from "@/components/Under100";
import { CatalogSeed } from "@/lib/catalog-context";
import { catalogSelectors } from "@/lib/catalog-seeds";
import { catalogSeed } from "@/lib/storefront-catalog-data";
import { storefrontCanonical } from "@/lib/storefront-seo";

export const metadata: Metadata = {
  title: "כל המוצרים עד 100 ₪",
  description: "בגדי עבודה, אביזרים וציוד נבחר במחיר של עד 100 ₪ באחים כהן.",
  alternates: storefrontCanonical("/under-100"),
};

export default async function Page() {
  return <CatalogSeed catalog={await catalogSeed(catalogSelectors.under100())}>
    <Under100Listing />
  </CatalogSeed>;
}
