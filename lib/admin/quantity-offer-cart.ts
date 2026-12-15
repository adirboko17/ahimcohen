import "server-only";
import { colorLabel, type Product, type VariantChoice } from "@/lib/catalog";
import { sizeLabel } from "@/lib/sizes";
import { kitCartProductId, kitComposition, kitRevision } from "@/lib/kits";
import { quantityOffer } from "@/lib/quantity-offers";
import { loadShopCatalog } from "@/lib/shopify/load-catalog";
import type { CartLineDraft } from "@/lib/shopify/types";
import type { PackUnit } from "@/lib/types";
import { activeManagedBundleTiers, bundleCartProductId, quantityOfferMappingKey, quantityOfferTier, visibleQuantityOffers, type AdminBundle, type AdminKit } from "./models";
import { bundleRevision, readBundleMappings } from "./bundle-mapping";
import { readAdminStore } from "./storage";

function variantDescription({ id, color, size, sku, optionsLabel }: VariantChoice, fallback = id) {
  const shownSize = sizeLabel(size);
  // Shopify joins line properties with "·", so each value uses commas only.
  const details = optionsLabel ? optionsLabel.split(/\s*·\s*/) : [
    color && `צבע ${colorLabel(color)}`,
    shownSize && (shownSize === "מידה אחת" ? shownSize : `מידה ${shownSize}`),
  ];
  return [...details, sku && `מק״ט ${sku}`].filter(Boolean).join(", ") || fallback;
}

function kitItemDescription(name: string, choice: VariantChoice, count: number) {
  const details = [`${count} יח׳`, variantDescription(choice, "")].filter(Boolean).join(", ");
  // Leave room for the selected options in Shopify cart.ts's 200-character value.
  const maxName = Math.max(1, 200 - details.length - " – ".length);
  const title = name.length > maxName ? name.slice(0, maxName - 1).trimEnd() + "…" : name;
  return `${title} – ${details}`;
}

// Both Shopify order emails pair _kit_photo_N with הרכב חבילה N. Keep the
// store CDN prefix in the templates so the order never contains a full image URL.
function kitPhoto(product: Product, choice: VariantChoice) {
  const candidates = [
    choice.image,
    product.colorGalleries?.[choice.color]?.[0],
    choice.color && product.choices?.find(item => item.color === choice.color && item.image)?.image,
    product.imgs?.[0],
  ];
  for (const url of candidates) {
    const file = url?.match(/^https:\/\/cdn\.shopify\.com\/s\/files\/1\/0863\/4017\/4130\/files\/([\w.%-]+(?:\?v=\d+)?)$/)?.[1];
    if (file && file.length <= 200) return file;
  }
}

export async function quantityOfferCartResolver() {
  const [catalog, store, mappings] = await Promise.all([loadShopCatalog(), readAdminStore(), readBundleMappings()]);
  const packs = new Map<string, { tier: AdminBundle; mappingKey: string; isQuantityOffer?: true }>();
  for (const offer of visibleQuantityOffers(store)) {
    if (offer.active && offer.sourceVariantIds?.length) {
      packs.set(bundleCartProductId(offer.id), { tier: quantityOfferTier(offer), mappingKey: quantityOfferMappingKey(offer.productId), isQuantityOffer: true });
    }
  }
  for (const tier of store.bundles) {
    if (tier.active && tier.mixedUnits && tier.sourceVariantIds?.length && tier.items.length === 1) {
      packs.set(bundleCartProductId(tier.id), { tier, mappingKey: tier.items[0][0] });
    }
  }
  const kits = new Map<string, AdminKit>(store.kits.flatMap((kit) =>
    kit.active && kit.offer?.revision === kitRevision(kit) ? [[kitCartProductId(kit.id), kit] as const] : []));
  const products = new Map(catalog.products.map((product) => [product.id, product]));
  const bySource = new Map(mappings.map((mapping) => [mapping.source_product_id, mapping]));

  return (pid: string, merchandiseId: string, quantity: number, units: PackUnit[]): CartLineDraft | undefined => {
    const kit = kits.get(pid);
    if (kit) {
      const parts = kit.offer?.variantId === merchandiseId ? kitComposition(kit.items, (id) => products.get(id), units) : undefined;
      if (!parts) return;
      const attributes = parts.map(({ product, choice, quantity: count }, index) => ({
        key: `הרכב חבילה ${index + 1}`, value: kitItemDescription(product.name, choice, count),
      }));
      parts.forEach(({ product, choice }, index) => {
        const photo = kitPhoto(product, choice);
        if (photo) attributes.push({ key: `_kit_photo_${index + 1}`, value: photo });
      });
      return {
        merchandiseId, quantity, configurationKey: JSON.stringify(parts.map(({ choice, quantity: count }) => [choice.id, count])),
        attributes,
      };
    }
    const pack = packs.get(pid);
    if (!pack) return;
    const { tier, mappingKey, isQuantityOffer } = pack;
    const [sourceId, unitCount] = tier.items[0];
    if (!Array.isArray(units) || units.length < 1 || units.length > unitCount) return;
    const product = products.get(sourceId);
    const mapping = bySource.get(mappingKey);
    if (!product || !mapping || (isQuantityOffer && quantityOffer(product)?.kind === "pack")) return;
    const activeTiers = isQuantityOffer ? [tier] : activeManagedBundleTiers(store.bundles, sourceId);
    if (mapping.revision !== bundleRevision(activeTiers)) return;
    const available = new Map(product.choices?.filter((choice) => choice.available).map((choice) => [choice.id, choice]));
    const packVariants = new Map(mapping.variants.filter((variant) => variant.tierId === tier.id && variant.price === tier.total)
      .map((variant) => [variant.sourceVariantId, variant.variantId]));
    const amounts = new Map<string, number>();
    for (const unit of units) {
      if (!unit || !Number.isInteger(unit.quantity) || unit.quantity < 1 || unit.quantity > unitCount ||
        !available.has(unit.variantId) || !packVariants.has(unit.variantId)) return;
      amounts.set(unit.variantId, (amounts.get(unit.variantId) ?? 0) + unit.quantity);
    }
    const composition = [...amounts].sort(([a], [b]) => a.localeCompare(b));
    if (composition.reduce((sum, [, count]) => sum + count, 0) !== unitCount ||
      packVariants.get(composition[0][0]) !== merchandiseId) return;
    return {
      merchandiseId, quantity, configurationKey: JSON.stringify(composition),
      attributes: composition.map(([id, count], index) => ({ key: `הרכב ${index + 1}`, value: `${count} יח׳ – ${variantDescription(available.get(id)!)}` })),
    };
  };
}
