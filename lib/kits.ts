import type { Product, VariantChoice } from "./catalog";
import type { AdminKit } from "./admin/models";
import type { PackUnit } from "./types";

const VARIANT_ID = /^gid:\/\/shopify\/ProductVariant\/\d+$/;

export function kitCartProductId(id: string) {
  return `kit-cart-${id}`;
}

/** Changes whenever the contents or price change, so a stale Shopify product is never sold. */
export function kitRevision(kit: Pick<AdminKit, "items" | "total">) {
  return JSON.stringify([kit.items, kit.total]);
}

export function kitRegularTotal(items: [string, number][], product: (id: string) => Product | undefined) {
  return items.reduce((sum, [id, quantity]) => sum + Math.round((product(id)?.price ?? 0) * 100) * quantity, 0) / 100;
}

export function sellableChoices(product: Product) {
  return product.choices?.filter((choice) => choice.available && VARIANT_ID.test(choice.id)) ?? [];
}

/** Cart products for kits whose Shopify product matches the saved contents and price. */
export function kitCartProducts(products: Product[], kits: AdminKit[]): Product[] {
  const byId = new Map(products.map((product) => [product.id, product]));
  return kits.flatMap((kit): Product[] => {
    const { offer } = kit;
    if (!kit.active || !offer || offer.revision !== kitRevision(kit)) return [];
    const items = kit.items.map(([id]) => byId.get(id));
    if (!items.length || items.some((item) => !item)) return [];
    const [first] = items as Product[];
    const available = (items as Product[]).every((item) => sellableChoices(item).length > 0);
    return [{
      id: kitCartProductId(kit.id), name: kit.name, cat: first.cat, sub: first.sub, price: kit.total, colors: [], sizes: [],
      imgs: first.imgs?.slice(0, 1), bundleSourceId: first.id, shopifyProductId: offer.shopifyId, kitItems: kit.items,
      choices: [{ id: offer.variantId, color: "", size: "", price: kit.total, available }],
    }];
  });
}

export type KitPart = { product: Product; choice: VariantChoice; quantity: number };

/** The chosen variant of every unit, or undefined unless the units fill the kit exactly. */
export function kitComposition(items: [string, number][], product: (id: string) => Product | undefined, units: PackUnit[]): KitPart[] | undefined {
  if (!Array.isArray(units) || !units.length || units.length > 250) return;
  const owners = new Map<string, { product: Product; choice: VariantChoice }>();
  for (const [id] of items) {
    const item = product(id);
    if (!item) return;
    for (const choice of sellableChoices(item)) owners.set(choice.id, { product: item, choice });
  }
  const amounts = new Map<string, number>();
  const perProduct = new Map<string, number>();
  for (const unit of units) {
    if (!unit || typeof unit.variantId !== "string" || !Number.isInteger(unit.quantity) || unit.quantity < 1) return;
    const owner = owners.get(unit.variantId);
    if (!owner) return;
    amounts.set(unit.variantId, (amounts.get(unit.variantId) ?? 0) + unit.quantity);
    perProduct.set(owner.product.id, (perProduct.get(owner.product.id) ?? 0) + unit.quantity);
  }
  if (perProduct.size !== items.length || items.some(([id, quantity]) => perProduct.get(id) !== quantity)) return;
  // Preserve the kit's product order and the catalog's variant order across repeated selections.
  const parts: KitPart[] = [];
  for (const [id, owner] of owners) {
    const quantity = amounts.get(id);
    if (quantity) parts.push({ ...owner, quantity });
  }
  return parts;
}
