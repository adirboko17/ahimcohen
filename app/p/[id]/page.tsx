import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ProductView } from "@/components/ProductView";
import { StructuredData } from "@/components/StructuredData";
import { bundleCartProductId, visibleQuantityOffers, type PublishedBundle } from "@/lib/admin/models";
import { managedBundleProducts } from "@/lib/admin/bundle-catalog";
import { applyApprovedFaces } from "@/lib/admin/face-reviews";
import { readAdminStore } from "@/lib/admin/storage";
import { publishedReviews } from "@/lib/admin/reviews";
import { loadShopCatalog } from "@/lib/shopify/load-catalog";
import { quantityOffer } from "@/lib/quantity-offers";
import { productStructuredData, storefrontCanonical, storefrontProductPath } from "@/lib/storefront-seo";
import { CatalogSeed } from "@/lib/catalog-context";
import { catalogSelectors } from "@/lib/catalog-seeds";
import { catalogSeed } from "@/lib/storefront-catalog-data";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ color?: string | string[]; size?: string | string[]; "quantity-offer"?: string | string[]; bundle?: string | string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const handle = decodeURIComponent(id);
  const catalog = await loadShopCatalog();
  const product = catalog.products.find((item) => item.id === handle);
  if (!product) return { title: "מוצר" };
  return {
    title: product.name,
    description: product.desc?.[0] || `${product.name} באחים כהן. פרטי המוצר, מידות וזמינות להזמנה באתר.`,
    alternates: storefrontCanonical(storefrontProductPath(product.id)),
  };
}

export default async function Page({ params, searchParams }: Props) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const handle = decodeURIComponent(id);
  const [catalog, admin] = await Promise.all([loadShopCatalog(), readAdminStore()]);
  const source = catalog.products.find((item) => item.id === handle);
  if (!source) notFound();
  const visibleOffers = visibleQuantityOffers(admin);
  const [reviews, bundleProducts] = await Promise.all([
    publishedReviews(admin.reviews, handle), managedBundleProducts(catalog.products, admin.bundles, visibleOffers),
  ]);
  const availableBundleProducts = new Set(bundleProducts.map(({ id }) => id));
  const requestedBundle = typeof query.bundle === "string" ? query.bundle : undefined;
  const selectedOffer = visibleOffers.find((offer) => offer.id === requestedBundle && offer.active && offer.productId === handle &&
    offer.sourceVariantIds?.length && availableBundleProducts.has(bundleCartProductId(offer.id)));
  const bundles = admin.bundles.flatMap(({ id, name, items, active, total, sourceVariantIds, bundleProductId, bestValue, mixedUnits }): PublishedBundle[] => {
    if (!active || items.length !== 1 || items[0][0] !== handle) return [];
    const tier = { id, name, quantity: items[0][1], ...(bestValue && { bestValue: true }) };
    if (sourceVariantIds) {
      const cartProductId = bundleCartProductId(id);
      return total !== undefined && availableBundleProducts.has(cartProductId) ? [{ ...tier, total, cartProductId, ...(mixedUnits && { mixedUnits: true }) }] : [];
    }
    if (bundleProductId) {
      const pack = bundleProductId !== handle && catalog.products.find((item) => item.id === bundleProductId);
      return pack ? [{ ...tier, total: pack.price, productId: pack.id }] : [];
    }
    return total === undefined ? [] : [{ ...tier, total }];
  });
  const initialBundle = requestedBundle;
  const linkedProduct = initialBundle && bundles.find((bundle) => bundle.id === initialBundle)?.productId;
  if (linkedProduct) redirect(`/p/${encodeURIComponent(linkedProduct)}`);
  const offerSelection: PublishedBundle[] | undefined = selectedOffer && [{
    id: selectedOffer.id, name: `${selectedOffer.quantity} יחידות`, quantity: selectedOffer.quantity,
    total: selectedOffer.total, cartProductId: bundleCartProductId(selectedOffer.id), quantityOffer: true,
    mixedUnits: quantityOffer(source)?.kind !== "pack" && new Set(source.choices?.filter(({ available }) => available)
      .map(({ color, size }) => JSON.stringify([color, size]))).size > 1,
  }];
  const fromQuantityOffer = query["quantity-offer"] === "1";
  const initialColor = typeof query.color === "string" ? query.color : undefined;
  const initialSize = typeof query.size === "string" ? query.size : undefined;
  const isBaseSelection = !initialBundle && !fromQuantityOffer && !initialColor && !initialSize;
  const setSetting = admin.sets.find(setting => setting.id === handle);
  const shownBundles = offerSelection ?? bundles;
  return <>
    {isBaseSelection && <StructuredData data={productStructuredData(applyApprovedFaces([source], admin.faceDecisions)[0])} />}
    <CatalogSeed catalog={await catalogSeed(catalogSelectors.product(handle, setSetting, shownBundles))}>
      <ProductView id={handle} desc={source.desc} setSetting={setSetting} reviews={reviews} bundles={shownBundles} initialBundle={initialBundle}
        fromQuantityOffer={fromQuantityOffer} initialColor={initialColor} initialSize={initialSize} />
    </CatalogSeed>
  </>;
}
