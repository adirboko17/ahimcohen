import type { MetadataRoute } from "next";
import { canonicalBrandName, catalogBrands } from "@/lib/brands";
import { loadStorefrontCatalog } from "@/lib/shopify/storefront-catalog";
import { storefrontProductPath, storefrontUrl } from "@/lib/storefront-seo";

export const dynamic = "force-dynamic";

const publicPages = [
  "/", "/business", "/brands", "/offers", "/quantity-offers", "/under-100", "/product-bundles",
  "/info/contact", "/info/faq", "/info/shipping", "/info/terms", "/info/privacy", "/info/accessibility",
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const { categories, products } = await loadStorefrontCatalog();
  const brandsWithProducts = new Set(products.map(product => canonicalBrandName(product.brand)?.toLowerCase()));
  const brandPages = catalogBrands(products)
    .filter(brand => brandsWithProducts.has(brand.name.toLowerCase()))
    .map(brand => `/brands/${encodeURIComponent(brand.id)}`);

  const pages = new Set([
    ...publicPages,
    ...categories.map(category => `/c/${encodeURIComponent(category.id)}`),
    ...brandPages,
    ...products.map(product => storefrontProductPath(product.id)),
  ]);

  return [...pages].map(path => ({ url: storefrontUrl(path) }));
}
