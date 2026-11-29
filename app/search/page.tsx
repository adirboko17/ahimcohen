import type { Metadata } from "next";
import { SearchResults } from "@/components/SearchResults";
import { CatalogSeed } from "@/lib/catalog-context";
import { catalogSelectors } from "@/lib/catalog-seeds";
import { catalogSeed } from "@/lib/storefront-catalog-data";

export const metadata: Metadata = { title: "תוצאות חיפוש" };

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { q } = await searchParams;
  const query = (Array.isArray(q) ? q[0] : q)?.trim() ?? "";
  return <CatalogSeed key={query} catalog={await catalogSeed(catalogSelectors.search(query))}>
    <SearchResults query={query} />
  </CatalogSeed>;
}
