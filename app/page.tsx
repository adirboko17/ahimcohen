import { randomInt } from "node:crypto";
import { Home } from "@/components/Home";
import { bundleCartProductId, heroIsPublished } from "@/lib/admin/models";
import { CatalogSeed } from "@/lib/catalog-context";
import { catalogSelectors } from "@/lib/catalog-seeds";
import { budgetPicks } from "@/lib/home-sections";
import { kitCartProductId } from "@/lib/kits";
import { catalogSeed, loadStorefront } from "@/lib/storefront-catalog-data";
import { storefrontOfferSettings } from "@/lib/storefront-offers";
import { storefrontCanonical } from "@/lib/storefront-seo";

export const metadata = { alternates: storefrontCanonical("/") };

export default async function Page() {
  const { admin: settings, view } = await loadStorefront();
  const kits = settings.kits.filter((kit) => kit.active).map(({ id, name, items, total }) => ({
    id, name, items, total, cartProductId: kitCartProductId(id), kit: true as const,
  }));
  const bundles = [...kits, ...settings.bundles.filter((bundle) => bundle.active && bundle.items.length > 1).map(({ id, name, items, total, bundleProductId, sourceVariantIds }) => ({
    id, name, items, total, bundleProductId, cartProductId: sourceVariantIds ? bundleCartProductId(id) : undefined,
  }))];
  const promotions = settings.heroes.filter((hero) => heroIsPublished(hero, settings.activeHero));
  const offerSettings = storefrontOfferSettings(settings);
  const budget = budgetPicks(view.products, randomInt(2 ** 32));
  return <CatalogSeed catalog={await catalogSeed(catalogSelectors.home(offerSettings, bundles, budget))}>
    <Home promotions={promotions} bundles={bundles} offerSettings={offerSettings} showNewArrivals budget={budget} />
  </CatalogSeed>;
}
