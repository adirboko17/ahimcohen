import "server-only";
import { setTimeout as pause } from "node:timers/promises";
import { adminGraphQL } from "@/lib/shopify/admin-bundles";
import { storefront } from "@/lib/shopify/client";
import { scanRedback, isPilotId, type SupplierProduct } from "./redback";
import { rescanWooModel, scanWooProduct } from "./woocommerce";
import { rescanShopify } from "./shopify-source";
import { isWorkerCarhartt, pricedProduct, productDomain, supplierImportExcluded, supplierKey, SupplierProductUnavailable, workerCarharttMessage, type StockChange } from "./catalog-model";
import { outlineDomain, outlineModelSku } from "./outline-model-sku";
import { importStatuses } from "./import-queue";
import { syncSupplierPrices } from "./price-sync";
import { finishStockUpdate, pendingStockUpdate, stageStockUpdate } from "./monitor-report";
import { readDraft, repairImportedSalePrices, repairMissingDraftBrand, verifyDraft, type SupplierShopifyProduct } from "./shopify";
import { savePreview, saveSyncedDraftVariants, shopFilter, supplierRequest, withLinkedProductLock, type Preview } from "./storage";

type SupplierLink = Pick<SupplierShopifyProduct, "source" | "tags">;
type ChannelProduct = SupplierLink & {
  id: string; handle: string; status: string; onSite: boolean; vendor: string;
  otherChannels: { nodes: { publication: { id: string } }[]; pageInfo: { hasNextPage: boolean } };
};

export function sitePublication() {
  const id = process.env.SHOPIFY_BUNDLE_PUBLICATION_ID?.trim();
  if (!id || !/^gid:\/\/shopify\/Publication\/\d+$/.test(id)) throw new Error("ערוץ המכירה של האתר אינו מוגדר.");
  return id;
}

export async function publicationStates(ids: string[]) {
  if (!ids.length) return [];
  const data = await adminGraphQL<{ nodes: (ChannelProduct | null)[] }>(
    `query SupplierChannels($ids:[ID!]!, $channel:ID!){ nodes(ids:$ids){ ... on Product {
      id handle status vendor onSite:publishedOnPublication(publicationId:$channel)
      tags source:metafield(namespace:"ahim_supplier",key:"product_id"){value}
      otherChannels:resourcePublicationsV2(first:50,onlyPublished:false){nodes{publication{id}} pageInfo{hasNextPage}}
    } } }`, { ids, channel: sitePublication() });
  return data.nodes.filter((product): product is ChannelProduct => product !== null);
}
export async function catalogPublicationStates(ids: string[]) {
  if (!ids.length) return [];
  type Status = Pick<ChannelProduct,"id"|"handle"|"status"|"onSite"|"vendor">;
  const data = await adminGraphQL<{nodes:(Status|null)[]}>(
    `query SupplierCatalogStatuses($ids:[ID!]!, $channel:ID!){nodes(ids:$ids){... on Product{
      id handle status vendor onSite:publishedOnPublication(publicationId:$channel)
    }}}`, {ids,channel:sitePublication()});
  return data.nodes.filter((s):s is Status => !!s);
}

function checkErrors(result: { userErrors: { message: string }[] }) {
  if (result.userErrors.length) throw new Error(result.userErrors.map(e => e.message).join(" · "));
}

function verifySupplierLink(row: Preview, product?: SupplierLink | null) {
  const supplier = supplierKey(productDomain(row.snapshot));
  if (product?.source?.value !== row.source_id || !product.tags.includes("supplier:" + supplier)) {
    throw new Error("לא ניתן לאמת את הקישור בין המוצר לספק.");
  }
}

export async function unpublishLinkedProduct(row: Preview) {
  return withLinkedProductLock(row, async () => {
    const id = row.shopify_product_id!;
    const [[product], tasks] = await Promise.all([
      publicationStates([id]),
      importStatuses(productDomain(row.snapshot), [row.source_id]),
    ]);
    verifySupplierLink(row, product);
    if (tasks.some(task => task.intent === "publish" && (task.state === "queued" || task.state === "running"))) {
      throw new Error("המוצר בתור לפרסום. אפשר להסיר אותו אחרי שפעולת הפרסום תסתיים.");
    }
    if (!product.onSite) return;
    const { publishableUnpublish } = await adminGraphQL<{
      publishableUnpublish: { publishable: { onSite: boolean } | null; userErrors: { message: string }[] };
    }>(`mutation UnpublishSupplierFromSite($id:ID!, $channel:ID!){
      publishableUnpublish(id:$id,input:[{publicationId:$channel}]){
        publishable{onSite:publishedOnPublication(publicationId:$channel)}
        userErrors{message}
      }
    }`, { id, channel: sitePublication() });
    checkErrors(publishableUnpublish);
    if (publishableUnpublish.publishable?.onSite !== false) {
      throw new Error("Shopify טרם אישרה את הסרת המוצר מהאתר. רעננו את הרשימה ובדקו שוב.");
    }
  });
}

// Live products follow the supplier: a size or color the supplier no longer lists is sold out, not deleted,
// so it returns with the same Shopify variant (and its order and cart references) when the supplier restocks it.
export function stockPlan(product: SupplierShopifyProduct, fresh: SupplierProduct, retireMissing = false) {
  const outline = fresh.domain === outlineDomain;
  const modelSku = outline ? outlineModelSku(fresh.id, product.title) : undefined;
  const source = new Map(fresh.variants.map(v => [v.id, v]));
  const manualVariations = product.manualVariations?.jsonValue === true;
  const variants = manualVariations
    ? product.variants.nodes.filter(variant => source.has(variant.source?.value ?? ""))
    : product.variants.nodes;
  if (!manualVariations) {
    const linked = new Set(product.variants.nodes.map(variant => variant.source?.value));
    if (!source.size || source.size !== fresh.variants.length || linked.size !== product.variants.nodes.length ||
      [...source.keys()].some(id => !linked.has(id)) || ![...linked].some(id => source.has(id ?? ""))) {
      throw new Error("רשימת הווריאציות השתנתה. יש לבדוק את ההתאמה לפני עדכון המלאי.");
    }
  }
  return variants.flatMap(variant => {
    const match = source.get(variant.source?.value ?? "");
    // Older imports may contain zero-priced, disabled sizes that the supplier has since removed.
    if (!match && (!variant.source?.value || !retireMissing && (!variant.price || Number(variant.price) !== 0 ||
      variant.inventoryPolicy !== "DENY" || variant.sellableOnlineQuantity !== 0))) {
      if (manualVariations) return [];
      throw new Error("רשימת הווריאציות השתנתה. יש לבדוק את ההתאמה לפני עדכון המלאי.");
    }
    if (!manualVariations && match && (variant.selectedOptions.length !== Object.keys(match.options).length ||
      variant.selectedOptions.some(option => match.options[option.name] !== option.value))) {
      throw new Error("מידה או צבע אינם תואמים לווריאציה המקושרת.");
    }
    if (!variant.inventoryItem.tracked) throw new Error("מעקב המלאי כבוי בווריאציה המקושרת.");
    const available = match?.available ?? false;
    const policy = available ? "CONTINUE" : "DENY";
    const value = available ? "in_stock" : "out_of_stock";
    const manualStock = variant.manualStock?.jsonValue === true;
    const siteAvailable = variant.inventoryPolicy === "CONTINUE" || variant.sellableOnlineQuantity > 0;
    const before = manualStock ? siteAvailable : variant.availability?.value === "in_stock" ? true : variant.availability?.value === "out_of_stock" ? false : null;
    const sku = outline ? modelSku : match?.sku;
    return [{
      id: variant.id, policy, value,
      sku: (variant.manualSku?.jsonValue === true ? variant.sku ?? sku : sku ?? variant.sku) || undefined,
      ...(variant.manualSku?.jsonValue !== true && typeof sku === "string" && sku !== (variant.sku ?? "") ? { supplierSku: sku } : {}),
      options: match?.options ?? Object.fromEntries(variant.selectedOptions.map(option => [option.name, option.value])),
      before, after: manualStock ? siteAvailable : available,
      changed: !manualStock && (variant.inventoryPolicy !== policy || variant.availability?.value !== value),
      sellable: manualStock ? siteAvailable : available || variant.sellableOnlineQuantity > 0,
    }];
  });
}

const sameOptions = (variant: SupplierShopifyProduct["variants"]["nodes"][number], options: Record<string, string>) =>
  variant.selectedOptions.length === Object.keys(options).length &&
  variant.selectedOptions.every(option => options[option.name] === option.value);

async function syncSupplierVariants(row: Preview, token: string, product: SupplierShopifyProduct, fresh: SupplierProduct) {
  if (product.manualVariations?.jsonValue === true) return null;
  const linked = new Map(product.variants.nodes.map(variant => [variant.source?.value ?? "", variant]));
  const added = fresh.variants.filter(variant => !linked.has(variant.id));
  const renamed = fresh.variants.flatMap(variant => {
    const current = linked.get(variant.id);
    return current && !sameOptions(current, variant.options) ? [{ current, variant }] : [];
  });
  if (!added.length && !renamed.length) return null;
  const names = product.variants.nodes[0]?.selectedOptions.map(option => option.name) ?? [];
  if (!fresh.variants.some(variant => linked.has(variant.id)) || product.variants.nodes.some(variant => !variant.source?.value) ||
    fresh.variants.some(variant => Object.keys(variant.options).length !== names.length || names.some(name => !(name in variant.options)))) {
    throw new Error("מבנה המוצר אצל הספק השתנה (למשל נוספה אפשרות בחירה חדשה, או שכל הווריאציות הוחלפו). יש לבדוק את המוצר ידנית מול דף הספק.");
  }
  if (product.variants.nodes.length + added.length > 2048) throw new Error("לספק יש יותר מידות וצבעים ממה ש־Shopify מאפשרת במוצר אחד.");
  const optionValues = (options: Record<string, string>) => names.map(name => ({ optionName: name, name: options[name] }));
  let priced = added;
  if (added.length) {
    const [site] = await supplierRequest<{ percent: number }>("ahim_supplier_sites", "GET", {
      ...shopFilter(), domain: "eq." + productDomain(row.snapshot), removed_at: "is.null", select: "percent",
    });
    if (!site) throw new Error("הספק אינו פעיל.");
    priced = pricedProduct({ ...fresh, variants: added }, site.percent ?? 0, row.manual_price).variants;
    const mediaByImage = new Map(fresh.variants.flatMap(variant => {
      const media = linked.get(variant.id)?.media.nodes[0]?.id;
      return media && variant.image ? [[variant.image, media] as const] : [];
    }));
    const media = [...new Set(priced.map(variant => variant.image).filter(url => url && !mediaByImage.has(url) &&
      !/\.svg$/i.test(new URL(url).pathname)))].map(url => ({ originalSource: url, mediaContentType: "IMAGE", alt: fresh.title }));
    const { productVariantsBulkCreate } = await adminGraphQL<{ productVariantsBulkCreate: { userErrors: { message: string }[] } }>(
      `mutation AddSupplierVariants($id:ID!,$variants:[ProductVariantsBulkInput!]!,$media:[CreateMediaInput!]){
        productVariantsBulkCreate(productId:$id,variants:$variants,media:$media,strategy:PRESERVE_STANDALONE_VARIANT){userErrors{message}}}`,
      { id: product.id, media, variants: priced.map(variant => ({
        price: variant.price.toFixed(2),
        optionValues: optionValues(variant.options),
        inventoryPolicy: variant.available ? "CONTINUE" : "DENY",
        inventoryItem: { tracked: true, sku: variant.sku },
        ...(mediaByImage.has(variant.image) ? { mediaId: mediaByImage.get(variant.image) }
          : media.some(item => item.originalSource === variant.image) ? { mediaSrc: [variant.image] } : {}),
        metafields: [
          { namespace: "ahim_supplier", key: "variant_id", type: "single_line_text_field", value: variant.id },
          { namespace: "ahim_supplier", key: "source_availability", type: "single_line_text_field", value: variant.available ? "in_stock" : "out_of_stock" },
          ...(variant.supplierRegular !== undefined ? [{ namespace: "ahim_supplier", key: "synced_price", type: "json",
            value: JSON.stringify({ regular: variant.supplierRegular, price: variant.price }) }] : []),
        ],
      })) });
    checkErrors(productVariantsBulkCreate);
  }
  if (renamed.length) {
    const { productVariantsBulkUpdate } = await adminGraphQL<{ productVariantsBulkUpdate: { userErrors: { message: string }[] } }>(
      `mutation RenameSupplierVariants($id:ID!,$variants:[ProductVariantsBulkInput!]!){
        productVariantsBulkUpdate(productId:$id,variants:$variants,allowPartialUpdates:false){userErrors{message}}}`,
      { id: product.id, variants: renamed.map(({ current, variant }) => ({ id: current.id, optionValues: optionValues(variant.options) })) });
    checkErrors(productVariantsBulkUpdate);
  }
  const approved = row.draft_snapshot;
  const options = new Map(renamed.map(({ variant }) => [variant.id, variant.options]));
  const draft = approved && { ...approved, variants: [
    ...approved.variants.map(variant => options.has(variant.id) ? { ...variant, options: options.get(variant.id)! } : variant),
    ...priced,
  ] };
  if (draft) await saveSyncedDraftVariants(row, token, draft);
  const updated = await readDraft({ id: product.id });
  if (!updated) throw new Error("לא ניתן לאמת את הקישור בין המוצר לספק.");
  return { product: updated, draft };
}

async function syncAvailability(id: string, plan: ReturnType<typeof stockPlan>) {
  const changes = plan.filter(item => item.changed || item.supplierSku !== undefined).map(item => ({
    id: item.id,
    ...(item.supplierSku !== undefined && { inventoryItem: { sku: item.supplierSku } }),
    ...(item.changed && { inventoryPolicy: item.policy, metafields: [
      { namespace: "ahim_supplier", key: "source_availability", type: "single_line_text_field", value: item.value },
    ] }),
  }));
  for (let i = 0; i < changes.length; i += 250) {
    const { productVariantsBulkUpdate } = await adminGraphQL<{
      productVariantsBulkUpdate: { userErrors: { message: string }[] };
    }>(`mutation SupplierStock($id:ID!, $variants:[ProductVariantsBulkInput!]!){
      productVariantsBulkUpdate(productId:$id, variants:$variants, allowPartialUpdates:false){ userErrors{message} }
    }`, { id, variants: changes.slice(i, i + 250) });
    checkErrors(productVariantsBulkUpdate);
  }
}

export async function makeVisible(product: Pick<ChannelProduct, "id" | "onSite" | "status">) {
  if (!product.onSite) {
    const { publishablePublish } = await adminGraphQL<{ publishablePublish: { userErrors: { message: string }[] } }>(
      `mutation PublishSupplierToSite($id:ID!, $channel:ID!){publishablePublish(id:$id,input:[{publicationId:$channel}]){userErrors{message}}}`,
      { id: product.id, channel: sitePublication() });
    checkErrors(publishablePublish);
  }
  if (product.status === "DRAFT") {
    const { productUpdate } = await adminGraphQL<{ productUpdate: { userErrors: { message: string }[] } }>(
      `mutation ActivateSupplierProduct($id:ID!){productUpdate(product:{id:$id,status:ACTIVE}){userErrors{message}}}`, { id: product.id });
    checkErrors(productUpdate);
  }
}

async function verifyOnSite(plan: Pick<ReturnType<typeof stockPlan>[number], "id" | "sellable">[]) {
  for (const delay of [0, 500, 1500, 3000]) {
    if (delay) await pause(delay);
    let verified = true;
    for (let i = 0; i < plan.length; i += 250) {
      const batch = plan.slice(i, i + 250);
      const data = await storefront<{ nodes: ({ id: string; availableForSale: boolean } | null)[] }>(
        `query SupplierLiveVariants($ids:[ID!]!){nodes(ids:$ids){... on ProductVariant{id availableForSale}}}`,
        { ids: batch.map(item => item.id) });
      const live = new Map(data.nodes.flatMap(v => v ? [[v.id, v.availableForSale] as const] : []));
      if (!batch.every(v => live.get(v.id) === v.sellable)) { verified = false; break; }
    }
    if (verified) return;
  }
  throw new Error("Shopify טרם אישרה באתר את זמינות כל הווריאציות. לחצו על סרוק עכשיו לבדיקה חוזרת.");
}

async function recoverStockUpdate(domain: string, id: string, product: SupplierShopifyProduct, onStockApplied: () => void) {
  const pending = await pendingStockUpdate(domain, id);
  if (!pending) return;
  const current = new Map(product.variants.nodes.map(variant => [variant.id, variant]));
  const verified = pending.changes.flatMap(change => {
    const variant = current.get(change.variantId);
    if (variant?.availability?.value !== (change.after ? "in_stock" : "out_of_stock") ||
        variant.inventoryPolicy !== (change.after ? "CONTINUE" : "DENY")) return [];
    return [{ id: variant.id, sellable: change.after || variant.sellableOnlineQuantity > 0 }];
  });
  const applied = verified.length === pending.changes.length;
  if (applied) await verifyOnSite(verified);
  await finishStockUpdate(domain, pending.id, applied);
  if (applied) onStockApplied();
}

function scanLinkedSource(row: Preview) {
  const model = row.draft_snapshot ?? row.snapshot;
  return model.wooFamily ? rescanWooModel(model) : row.snapshot.platform === "shopify" ? rescanShopify(model) :
    row.snapshot.domain || !isPilotId(row.source_id) ? scanWooProduct(productDomain(row.snapshot), row.source_id) : scanRedback(row.source_id);
}

export type SupplierChangePreview = {
  live: boolean; gone: boolean; manual: boolean; total: number;
  removed: string[]; retired: string[]; soldOut: string[]; restocked: string[]; added: string[]; renamed: { from: string; to: string }[];
};

// Read-only: what "rescan and approve" would change on the linked Shopify product.
export async function previewSupplierChanges(row: Preview): Promise<SupplierChangePreview> {
  const id = row.shopify_product_id!;
  const [fresh, [channel], product] = await Promise.all([
    scanLinkedSource(row).catch((error: unknown) => {
      if (error instanceof SupplierProductUnavailable) return null;
      throw error;
    }), publicationStates([id]), readDraft({ id }),
  ]);
  if (!product || !channel) throw new Error("לא ניתן לאמת את הקישור בין המוצר לספק.");
  verifySupplierLink(row, product);
  const nodes = product.variants.nodes;
  const names = nodes[0]?.selectedOptions.map(option => option.name) ?? [];
  const shopLabel = (variant: typeof nodes[number]) => variant.selectedOptions.map(option => option.value).join(" · ");
  const label = (options: Record<string, string>) =>
    (names.every(name => name in options) ? names.map(name => options[name]) : Object.values(options)).join(" · ");
  const inStock = (variant: typeof nodes[number]) => variant.inventoryPolicy === "CONTINUE" || variant.sellableOnlineQuantity > 0;
  const followsSupplier = (variant: typeof nodes[number]) => variant.manualStock?.jsonValue !== true;
  const source = new Map((fresh?.variants ?? []).map(variant => [variant.id, variant]));
  const linked = new Map(nodes.map(variant => [variant.source?.value ?? "", variant]));
  const unmatched = nodes.filter(variant => !source.has(variant.source?.value ?? ""));
  return {
    live: channel.status === "ACTIVE" && channel.onSite,
    gone: !fresh,
    manual: product.manualVariations?.jsonValue === true,
    total: nodes.length,
    removed: fresh ? unmatched.filter(variant => followsSupplier(variant) && inStock(variant)).map(shopLabel) : [],
    retired: fresh ? unmatched.filter(variant => !inStock(variant)).map(shopLabel) : [],
    soldOut: nodes.filter(variant => followsSupplier(variant) && inStock(variant) &&
      (!fresh || source.get(variant.source?.value ?? "")?.available === false)).map(shopLabel),
    restocked: nodes.filter(variant => followsSupplier(variant) && !inStock(variant) &&
      source.get(variant.source?.value ?? "")?.available === true).map(shopLabel),
    added: (fresh?.variants ?? []).filter(variant => !linked.has(variant.id)).map(variant => label(variant.options)),
    renamed: (fresh?.variants ?? []).flatMap(variant => {
      const current = linked.get(variant.id);
      return current && !sameOptions(current, variant.options) ? [{ from: shopLabel(current), to: label(variant.options) }] : [];
    }),
  };
}

export async function refreshLinkedProduct(row: Preview, publish: boolean,
  monitor?: { startedAt: string | null; onStockApplied: () => void } | (() => void), scanned?: SupplierProduct) {
  const scan = typeof monitor === "function" ? undefined : monitor;
  const onStockApplied = typeof monitor === "function" ? monitor : scan?.onStockApplied;
  if (publish && isWorkerCarhartt(row.snapshot, row.draft_snapshot?.brand)) throw new Error(workerCarharttMessage);
  if (publish && row.review_state === "ignored") throw new Error(supplierImportExcluded);
  return withLinkedProductLock(row, async (token, locked = row) => {
    row = locked;
    const id = row.shopify_product_id!;
    const model = row.draft_snapshot ?? row.snapshot;
    let gone = false;
    const [fresh, [channelProduct], product] = await Promise.all([
      (!model.wooFamily && scanned && scanned.id === row.source_id && !!scanned.workerFamily === !!row.draft_snapshot?.workerFamily
        ? Promise.resolve(scanned) : scanLinkedSource(row))
        .catch((error: unknown) => {
          if (!(error instanceof SupplierProductUnavailable)) throw error;
          gone = true;
          return { ...row.snapshot, variants: row.snapshot.variants.map(variant => ({ ...variant, available: false })) };
        }), publicationStates([id]), readDraft({ id }),
    ]);
    if (!product || !channelProduct) {
      throw new Error("לא ניתן לאמת את הקישור בין המוצר לספק.");
    }
    verifySupplierLink(row, product);
    if (publish && isWorkerCarhartt(row.snapshot, fresh.brand, channelProduct.vendor)) throw new Error(workerCarharttMessage);
    const live = channelProduct.status === "ACTIVE" && channelProduct.onSite;
    if (gone && !live && publish) throw new SupplierProductUnavailable("הספק הוריד את המוצר או שכל המידות אזלו, ולכן אין מה לפרסם.");
    if (!publish && !live) {
      await savePreview(fresh);
      return { live: false, handle: channelProduct.handle, pricesChanged: false };
    }
    if (gone) {
      const linkedIds = new Set(product.variants.nodes.map(variant => variant.source?.value));
      fresh.variants = fresh.variants.filter(variant => linkedIds.has(variant.id));
    }
    const synced = live && !gone ? await syncSupplierVariants(row, token, product, fresh) : null;
    if (synced?.draft) row = { ...row, draft_snapshot: synced.draft };
    if (synced) onStockApplied?.();
    const linkedProduct = synced?.product ?? product;
    let priceRow = row;
    let priceProduct = linkedProduct;
    if (!live) {
      if (!["ACTIVE","DRAFT"].includes(channelProduct.status)) throw new Error("מצב המוצר אינו מאפשר פרסום.");
      if (channelProduct.status === "DRAFT" && (channelProduct.otherChannels.pageInfo.hasNextPage ||
        channelProduct.otherChannels.nodes.some(node => node.publication.id !== sitePublication()))) {
        throw new Error("לטיוטה משויכים ערוצים נוספים. יש להסיר את שיוכם כדי לפרסם רק באתר.");
      }
      if (!row.collection_ids.length) throw new Error("לטיוטה אין אוספים מאושרים.");
      const repaired = await repairImportedSalePrices(row, product, token);
      const branded = await repairMissingDraftBrand({ ...row, draft_snapshot: repaired.snapshot ?? null }, repaired.product, token, fresh);
      verifyDraft(branded.product, branded.snapshot ?? row.snapshot, row.collection_ids, false);
      priceRow = { ...row, draft_snapshot: branded.snapshot ?? null };
      priceProduct = branded.product;
    }
    const domain = productDomain(row.snapshot);
    if (scan && live) await recoverStockUpdate(domain, row.source_id, linkedProduct, scan.onStockApplied);
    const plan = stockPlan(linkedProduct, fresh, live);
    let event: string | undefined;
    if (scan && live) {
      const changes: StockChange[] = plan.filter(item => item.before !== item.after).map(item => ({
        variantId: item.id, sku: item.sku, options: item.options, before: item.before, after: item.after, siteAvailable: item.sellable,
      }));
      if (changes.length) {
        event = await stageStockUpdate(domain, row.source_id, fresh.title, channelProduct.handle, changes, scan.startedAt);
      }
    }
    await syncAvailability(id, plan);
    if (!live) await makeVisible(channelProduct);
    await verifyOnSite(plan);
    if (plan.some(item => item.changed || item.supplierSku !== undefined)) onStockApplied?.();
    if (event) await finishStockUpdate(domain, event, true);
    const pricesChanged = await syncSupplierPrices(priceRow, token, priceProduct, fresh);
    if (pricesChanged) onStockApplied?.();
    await savePreview(fresh);
    return { live: true, handle: channelProduct.handle, pricesChanged };
  });
}
