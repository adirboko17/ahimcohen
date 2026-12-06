import type { Metadata } from "next";
import { ProductBundles } from "@/components/ProductBundles";
import { CatalogSeed } from "@/lib/catalog-context";
import { catalogSelectors } from "@/lib/catalog-seeds";
import { storefrontProductBundles, visibleProductBundles } from "@/lib/home-sections";
import { catalogSeed, loadStorefront } from "@/lib/storefront-catalog-data";
import { storefrontCanonical } from "@/lib/storefront-seo";

export const metadata: Metadata = {
  title: "חבילות מוצרים",
  description: "חבילות מוצרים במחיר משולב באחים כהן, עם בחירת צבע ומידה לכל פריט.",
  alternates: storefrontCanonical("/product-bundles"),
};

export default async function Page() {
  const { admin, view } = await loadStorefront();
  const bundles = visibleProductBundles(view.product, storefrontProductBundles(admin));
  return <CatalogSeed catalog={await catalogSeed(catalogSelectors.productBundles(bundles))}>
    <main className="wrap sec product-bundles-page">
      <h1 className="k page-title">חבילות מוצרים</h1>
      <ProductBundles bundles={bundles} />
    </main>
  </CatalogSeed>;
}
