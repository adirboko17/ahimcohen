import type { Metadata } from "next";
import { Home } from "@/components/Home";
import { CatalogSeed } from "@/lib/catalog-context";
import { catalogSelectors } from "@/lib/catalog-seeds";
import { budgetPicks } from "@/lib/home-sections";
import { catalogSeed, loadStorefront } from "@/lib/storefront-catalog-data";

export const metadata: Metadata = {
  title: "תצוגה מקדימה להירו",
  robots: { index: false, follow: false },
};

export default async function HeroPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ variant?: string }>;
}) {
  const { variant } = await searchParams;
  const budget = budgetPicks((await loadStorefront()).view.products, 0);
  return <CatalogSeed catalog={await catalogSeed(catalogSelectors.home(undefined, [], budget))}>
    <Home heroPreview={variant === "fade" ? "fade" : "wide"} budget={budget} />
  </CatalogSeed>;
}
