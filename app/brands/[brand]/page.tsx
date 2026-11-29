import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BrandView } from "@/components/BrandView";
import { brandById, catalogBrands } from "@/lib/brands";
import { loadShopCatalog } from "@/lib/shopify/load-catalog";
import { storefrontCanonical } from "@/lib/storefront-seo";
import { CatalogSeed } from "@/lib/catalog-context";
import { catalogSelectors } from "@/lib/catalog-seeds";
import { catalogSeed } from "@/lib/storefront-catalog-data";
import { cache } from "react";

const resolveBrand = cache(async (id: string) => {
  if (!id.startsWith("brand-")) return brandById(id);
  const { products } = await loadShopCatalog();
  return catalogBrands(products).find(brand => brand.id === id);
});

type Props = { params: Promise<{ brand: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const brand = await resolveBrand((await params).brand);
  if (!brand) return { title: "מותג" };
  return {
    title: brand.name,
    description: `מוצרי ${brand.name} באחים כהן. ביגוד, הנעלה וציוד לעבודה.`,
    alternates: storefrontCanonical(`/brands/${encodeURIComponent(brand.id)}`),
  };
}

export default async function Page({ params }: Props) {
  const brand = await resolveBrand((await params).brand);
  if (!brand) notFound();
  return <CatalogSeed key={brand.id} catalog={await catalogSeed(catalogSelectors.brand(brand))}>
    <BrandView brand={brand} />
  </CatalogSeed>;
}
