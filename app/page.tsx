import { randomInt } from "node:crypto";
import { Home } from "@/components/Home";
import { readAdminStore } from "@/lib/admin/storage";
import { bundleCartProductId, heroIsPublished } from "@/lib/admin/models";
import { storefrontOfferSettings } from "@/lib/storefront-offers";
import { storefrontCanonical } from "@/lib/storefront-seo";

export const metadata = { alternates: storefrontCanonical("/") };

export default async function Page() {
  const settings = await readAdminStore();
  const bundles = settings.bundles.filter((bundle) => bundle.active && bundle.items.length > 1).map(({ id, name, items, total, bundleProductId, sourceVariantIds }) => ({
    id, name, items, total, bundleProductId, cartProductId: sourceVariantIds ? bundleCartProductId(id) : undefined,
  }));
  const promotions = settings.heroes.filter((hero) => heroIsPublished(hero, settings.activeHero));
  return <Home promotions={promotions} bundles={bundles} offerSettings={storefrontOfferSettings(settings)} showNewArrivals budgetSeed={randomInt(2 ** 32)} />;
}
