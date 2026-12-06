import "server-only";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Product } from "@/lib/catalog";
import type { AdminKit, KitOffer } from "@/lib/admin/models";
import { kitRevision } from "@/lib/kits";
import { adminGraphQL } from "./admin-bundles";
import { readSetOfferStatus, setOfferStatus } from "./product-set-offer";
import { storefront } from "./client";

type UserError = { message: string };
type KitProduct = { id: string; tags: string[]; publishedOnPublication: boolean; variants: { nodes: { id: string; sku: string | null; price: string }[] } };

const fields = "id tags publishedOnPublication(publicationId: $publication) variants(first: 5) { nodes { id sku price } }";
const optionName = "ערכה";

function checkErrors(errors: UserError[]) {
  if (errors.length) throw new Error(errors.map(({ message }) => message).join(" · "));
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

export async function syncKitOffer(kit: AdminKit, products: Product[]): Promise<KitOffer> {
  const publicationId = process.env.SHOPIFY_BUNDLE_PUBLICATION_ID?.trim();
  if (!publicationId || !/^gid:\/\/shopify\/Publication\/\d+$/.test(publicationId)) throw new Error("נדרש מזהה ערוץ המכירה של האתר ב־Shopify.");
  const digest = createHash("sha256").update(kit.id).digest("hex").slice(0, 24);
  const handle = `ahim-kit-${digest}`;
  const tag = `managed:${handle}`;
  const sku = `KIT-${digest}`;
  const find = (identifier: { id: string } | { handle: string }) => adminGraphQL<{ productByIdentifier: KitProduct | null }>(
    `query KitTarget($identifier: ProductIdentifierInput!, $publication: ID!) { productByIdentifier(identifier: $identifier) { ${fields} } }`,
    { identifier, publication: publicationId });
  const matched = kit.offer ? (await find({ id: kit.offer.shopifyId })).productByIdentifier : null;
  const existing = matched ?? (await find({ handle })).productByIdentifier;
  if (existing && !existing.tags.includes(tag)) throw new Error("כתובת מוצר הערכה ב־Shopify כבר בשימוש.");

  const byId = new Map(products.map((product) => [product.id, product]));
  const contents = kit.items.map(([id, quantity]) => `<li>${quantity} × ${escapeHtml(byId.get(id)?.name ?? id)}</li>`).join("");
  const image = kit.items.map(([id]) => byId.get(id)?.imgs?.[0]).find(Boolean);
  const { productSet } = await adminGraphQL<{ productSet: { product: KitProduct | null; userErrors: UserError[] } }>(
    `mutation SetKit($input: ProductSetInput!, $identifier: ProductSetIdentifiers!, $publication: ID!) {
      productSet(input: $input, identifier: $identifier, synchronous: true) { product { ${fields} } userErrors { message } }
    }`, {
      publication: publicationId,
      identifier: existing ? { id: existing.id } : { handle },
      input: {
        title: `ערכה — ${kit.name}`, handle, status: "ACTIVE", tags: ["bundle", "kit", tag], descriptionHtml: `<ul>${contents}</ul>`,
        ...(!existing && image ? { files: [{ originalSource: image, contentType: "IMAGE" }] } : {}),
        productOptions: [{ name: optionName, values: [{ name: optionName }] }],
        variants: [{
          id: existing?.variants.nodes.find((variant) => variant.sku === sku)?.id, sku, price: kit.total.toFixed(2),
          optionValues: [{ optionName, name: optionName }], inventoryPolicy: "CONTINUE", inventoryItem: { tracked: false, requiresShipping: true },
        }],
      },
    });
  checkErrors(productSet.userErrors);
  const saved = productSet.product;
  const variant = saved?.variants.nodes.find((item) => item.sku === sku);
  if (!saved || !variant || Number(variant.price) !== kit.total) throw new Error("Shopify לא החזירה את מוצר הערכה במחיר הנכון.");

  if (!saved.publishedOnPublication) {
    const { publishablePublish } = await adminGraphQL<{ publishablePublish: { userErrors: UserError[] } }>(
      "mutation PublishKit($id: ID!, $input: [PublicationInput!]!) { publishablePublish(id: $id, input: $input) { userErrors { message } } }",
      { id: saved.id, input: [{ publicationId }] });
    checkErrors(publishablePublish.userErrors);
  }

  // A newly published variant can take a moment to appear in Storefront API.
  for (const pause of [0, 350, 900, 1800]) {
    if (pause) await delay(pause);
    const { node } = await storefront<{ node: { availableForSale: boolean; price: { amount: string; currencyCode: string } } | null }>(
      "query CheckKit($id: ID!) { node(id: $id) { ... on ProductVariant { availableForSale price { amount currencyCode } } } }", { id: variant.id });
    if (node?.availableForSale && node.price.currencyCode === "ILS" && Number(node.price.amount) === kit.total) {
      return { shopifyId: saved.id, variantId: variant.id, price: kit.total, revision: kitRevision(kit) };
    }
  }
  throw new Error("מוצר הערכה עדיין אינו זמין במחיר הנכון בערוץ המכירה של האתר. נסו לשמור שוב.");
}

export async function archiveKitOffer(offer: KitOffer) {
  const status = await readSetOfferStatus(offer.shopifyId);
  if (status && status !== "ARCHIVED") await setOfferStatus(offer.shopifyId, "ARCHIVED");
}
