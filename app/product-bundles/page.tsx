import type { Metadata } from "next";
import Link from "next/link";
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
    <main className="wrap product-bundles-page">
      <nav className="crumbs" aria-label="נתיב ניווט">
        <Link href="/">בית</Link>
        <span aria-hidden="true">/</span>
        <span className="now" aria-current="page">חבילות מוצרים</span>
      </nav>
      <header className="offers-catalog-heading">
        <h1 className="k page-title">חבילות מוצרים</h1>
        {bundles.length > 0 && <span className="muted">{bundles.length === 1 ? "חבילה אחת" : `${bundles.length} חבילות`}</span>}
      </header>
      <ProductBundles bundles={bundles} />
    </main>
  </CatalogSeed>;
}
