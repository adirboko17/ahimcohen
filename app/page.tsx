import { randomInt } from "node:crypto";
import { Home } from "@/components/Home";
import { heroIsPublished } from "@/lib/admin/models";
import { CatalogSeed } from "@/lib/catalog-context";
import { catalogSelectors } from "@/lib/catalog-seeds";
import { budgetPicks, storefrontProductBundles } from "@/lib/home-sections";
import { catalogSeed, loadStorefront } from "@/lib/storefront-catalog-data";
import { storefrontOfferSettings } from "@/lib/storefront-offers";
import { storefrontCanonical } from "@/lib/storefront-seo";

export const metadata = { alternates: storefrontCanonical("/") };

export default async function Page() {
  const { admin: settings, view } = await loadStorefront();
  const bundles = storefrontProductBundles(settings);
  const promotions = settings.heroes.filter((hero) => heroIsPublished(hero, settings.activeHero));
  const offerSettings = storefrontOfferSettings(settings);
  const budget = budgetPicks(view.products, randomInt(2 ** 32));
  return <CatalogSeed catalog={await catalogSeed(catalogSelectors.home(offerSettings, bundles, budget))}>
    <Home promotions={promotions} bundles={bundles} offerSettings={offerSettings} showNewArrivals budget={budget} />
  </CatalogSeed>;
}
