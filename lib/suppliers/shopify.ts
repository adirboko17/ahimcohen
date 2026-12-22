import "server-only";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { adminGraphQL } from "@/lib/shopify/admin-bundles";
import { shopDomain } from "@/lib/shopify/config";
import { type SupplierProduct } from "./redback";
import { reserveDraft, saveCorrectedDraftBrand, saveCorrectedDraftPrices, saveDraftId, saveVerification, type Preview } from "./storage";

import { isWorkerCarhartt, originalPriceSnapshot, pricedProduct, productBrand, productDomain, supplierImportExcluded, supplierKey, workerCarharttMessage } from "./catalog-model";
import { outlineDomain, outlineModelSku } from "./outline-model-sku";
import { publicBytes } from "./public-source";
import { detectSupplierBrand } from "./brand";

type Collection = { id: string; title: string; handle: string; onSite?: boolean; ruleSet: null | { appliedDisjunctively: boolean } };
type Connection<T> = { nodes: T[]; pageInfo?: { hasNextPage: boolean; endCursor: string } };
export async function supplierCollections(publication?: string) {
  const all: Collection[] = [];
  let after: string | null = null;
  do {
    const data: {
      shop: { currencyCode: string };
      collections: Connection<Collection> & { pageInfo: { endCursor: string; hasNextPage: boolean } };
    } = await adminGraphQL(
      `query SupplierCollections($after:String${publication ? ",$publication:ID!" : ""}){
        shop {currencyCode} collections(first:250,after:$after){
        nodes {id title handle ruleSet {appliedDisjunctively} ${publication ? "onSite:publishedOnPublication(publicationId:$publication)" : ""}}
        pageInfo{endCursor hasNextPage}}}`,
      publication ? { after, publication } : { after },
    );
    if (data.shop.currencyCode !== "ILS") throw new Error("מטבע החנות שונה ממטבע הספק.");
    all.push(...data.collections.nodes);
    after = data.collections.pageInfo.hasNextPage ? data.collections.pageInfo.endCursor : null;
  } while (after);
  return all;
}

export async function manualCollections() {
  return (await supplierCollections()).filter(c => !c.ruleSet);
}

type Memberships = { id: string; collections: Required<Connection<{ id: string }>>; reviewedCategory?: { value: string } | null };

export async function supplierCollectionMemberships(productIds: string[], reviews?: Map<string, string>) {
  const ids = [...new Set(productIds)];
  const result = new Map<string, string[]>();
  for (let start = 0; start < ids.length; start += 20) {
    const { nodes } = await adminGraphQL<{ nodes: (Memberships | null)[] }>(
      `query SupplierProductCollections($ids:[ID!]!){nodes(ids:$ids){... on Product{
        id collections(first:40){nodes{id} pageInfo{hasNextPage endCursor}}
        ${reviews ? 'reviewedCategory:metafield(namespace:"ahim_supplier",key:"reviewed_category"){value}' : ""}}}}`,
      { ids: ids.slice(start, start + 20) },
    );
    for (const node of nodes) {
      if (!node) continue;
      let page = node.collections;
      const collections = page.nodes.map(c => c.id);
      while (page.pageInfo.hasNextPage) {
        const after = page.pageInfo.endCursor;
        const { product } = await adminGraphQL<{ product: Memberships | null }>(
          `query SupplierProductCollectionsPage($id:ID!,$after:String){product(id:$id){
            id collections(first:100,after:$after){nodes{id} pageInfo{hasNextPage endCursor}}}}`,
          { id: node.id, after },
        );
        if (!product || !after || product.collections.pageInfo.endCursor === after) {
          throw new Error("רשימת האוספים של מוצר מקושר לא נקראה במלואה.");
        }
        page = product.collections;
        collections.push(...page.nodes.map(c => c.id));
      }
      result.set(node.id, collections);
      if (node.reviewedCategory) reviews?.set(node.id, node.reviewedCategory.value);
    }
  }
  return result;
}

export async function addSupplierCollectionMembership(productId: string, collectionId: string) {
  const { collectionAddProducts } = await adminGraphQL<{ collectionAddProducts: { userErrors: { message: string }[] } }>(
    `mutation AddSupplierProductToCategory($id:ID!,$productIds:[ID!]!){
      collectionAddProducts(id:$id,productIds:$productIds){userErrors{message}}}`,
    { id: collectionId, productIds: [productId] },
  );
  checkErrors(collectionAddProducts.userErrors);
}

export async function removeSupplierCollectionMembership(productId: string, collectionId: string) {
  const { collectionRemoveProducts } = await adminGraphQL<{ collectionRemoveProducts: { job: { id: string } | null; userErrors: { message: string }[] } }>(
    `mutation RemoveSupplierProductFromCategory($id:ID!,$productIds:[ID!]!){
      collectionRemoveProducts(id:$id,productIds:$productIds){job{id} userErrors{message}}}`,
    { id: collectionId, productIds: [productId] },
  );
  checkErrors(collectionRemoveProducts.userErrors);
  if (!collectionRemoveProducts.job) throw new Error("Shopify טרם אישרה את הסרת השיוך הקודם.");
}

export async function markSupplierCategoryReviewed(productId: string, collectionId: string) {
  const { metafieldsSet } = await adminGraphQL<{ metafieldsSet: { userErrors: { message: string }[] } }>(
    `mutation MarkSupplierCategoryReviewed($metafields:[MetafieldsSetInput!]!){
      metafieldsSet(metafields:$metafields){userErrors{message}}}`,
    { metafields: [{ ...meta("reviewed_category", collectionId), ownerId: productId }] },
  );
  checkErrors(metafieldsSet.userErrors);
}

type FileInput = { originalSource: string; filename: string; alt: string; contentType: "IMAGE" };
export async function stageProductImage(file: Blob, filename: string) {
  type Target = { url: string; resourceUrl: string; parameters: { name: string; value: string }[] };
  const { stagedUploadsCreate } = await adminGraphQL<{
    stagedUploadsCreate: { stagedTargets: Target[]; userErrors: { message: string }[] };
  }>(
    `mutation StageProductImage($input:[StagedUploadInput!]!){stagedUploadsCreate(input:$input){
      stagedTargets{url resourceUrl parameters{name value}} userErrors{message}}}`,
    { input: [{ filename, mimeType: file.type, resource: "IMAGE", httpMethod: "POST", fileSize: String(file.size) }] },
  );
  checkErrors(stagedUploadsCreate.userErrors);
  const target = stagedUploadsCreate.stagedTargets[0];
  if (!target) throw new Error("Shopify לא החזירה יעד העלאה לתמונה.");
  const form = new FormData();
  target.parameters.forEach(({ name, value }) => form.append(name, value));
  form.append("file", file, filename);
  const uploaded = await fetch(target.url, { method: "POST", body: form, signal: AbortSignal.timeout(25000) });
  if (!uploaded.ok) throw new Error("העלאת התמונה ל־Shopify נכשלה.");
  return target.resourceUrl;
}

async function shopifyImage(product: SupplierProduct, url: string, index: number): Promise<FileInput> {
  const prefix = `${supplierKey(productDomain(product))}-${product.id}-${index + 1}`;
  let originalSource = url;
  let extension = new URL(url).pathname.split(".").pop()!;
  if (extension.toLowerCase() === "svg") {
    const svg = await publicBytes(new URL(url), 16 * 1024 * 1024);
    if (svg.status !== 200) throw new Error("קריאת תמונת הצבע נכשלה.");
    const png = await sharp(svg.body, { limitInputPixels: 24_000_000 }).png().toBuffer();
    originalSource = await stageProductImage(new Blob([new Uint8Array(png)], { type: "image/png" }), prefix + ".png");
    extension = "png";
  }
  return {
    originalSource,
    filename: prefix + "." + extension,
    contentType: "IMAGE",
    alt: supplierImageAlt(product, url, index),
  };
}

function supplierImageAlt(p: SupplierProduct, url: string, index: number) {
  const gallery = Object.entries(p.workerFamily?.galleries ?? {}).find(([, images]) => images.includes(url));
  if (gallery) return p.title.split(" · דגם ")[0] + " - " + gallery[0] + " · תמונה " + (gallery[1].indexOf(url) + 1);
  return p.title + " · תמונה " + (index + 1);
}

const meta = (key: string, value: string) => ({
  namespace: "ahim_supplier",
  key,
  type: "single_line_text_field",
  value,
});
const escapeText = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
function checkErrors(errors: { message: string }[]) {
  if (errors.length) throw new Error(errors.map((x) => x.message).join(" · "));
}
function supplierHandle(p: SupplierProduct) {
  const domain = productDomain(p);
  const key =
    domain === "redback.co.il" ? "redback" : createHash("sha256").update(domain).digest("hex").slice(0, 16);
  return `ahim-${key}-${p.id}`;
}
async function createDraft(p: SupplierProduct, collections: string[], reviewedCategory?: string) {
  if (p.variants.length > 250 || p.images.length > 250)
    throw new Error("מוצר זה דורש ייבוא מדורג של יותר מ־250 וריאציות או תמונות.");
  const files = new Map<string, FileInput>();
  for (const [index, url] of p.images.entries()) files.set(url, await shopifyImage(p, url, index));
  const optionNames = Object.keys(p.variants[0].options);
  const input = {
    title: p.title,
    status: "DRAFT",
    vendor: productBrand(p),
    handle: supplierHandle(p),
    tags: [productBrand(p), "supplier:" + supplierKey(productDomain(p))].filter(Boolean),
    collections,
    files: [...files.values()],
    descriptionHtml: p.description.map((line) => `<p>${escapeText(line)}</p>`).join(""),
    metafields: [meta("product_id", p.id), meta("supplier", productDomain(p)), meta("source_url", p.url),
      ...(reviewedCategory ? [meta("reviewed_category", reviewedCategory)] : [])],
    productOptions: optionNames.map((name) => ({
      name,
      values: [...new Set(p.variants.map((v) => v.options[name]))].map((name) => ({ name })),
    })),
    variants: p.variants.map((v) => ({
      sku: v.sku,
      price: v.price.toFixed(2),
      compareAtPrice: null,
      optionValues: optionNames.map((name) => ({ optionName: name, name: v.options[name] })),
      file: files.get(v.image),
      inventoryPolicy: "DENY",
      inventoryItem: { tracked: true },
      metafields: [
        meta("variant_id", v.id),
        meta("source_availability", v.available ? "in_stock" : "out_of_stock"),
      ],
    })),
  };
  const { productSet } = await adminGraphQL<{
    productSet: { product: { id: string } | null; userErrors: { message: string }[] };
  }>(
    `mutation CreateSupplierDraft($input:ProductSetInput!){productSet(input:$input,synchronous:true){product{id} userErrors{message}}}`,
    { input },
  );
  checkErrors(productSet.userErrors);
  if (!productSet.product) throw new Error("Shopify לא החזירה מזהה טיוטה.");
  return productSet.product.id;
}

type Media = { id: string; status: string; alt: string; image?: { url: string } | null };
export type SupplierShopifyProduct = {
  id: string;
  status: string;
  title: string;
  vendor: string;
  tags: string[];
  source: { value: string } | null;
  description: string;
  manualTitle?: { jsonValue: boolean } | null;
  manualDescription?: { jsonValue: boolean } | null;
  manualVariations?: { jsonValue: boolean } | null;
  collections: Connection<{ id: string }>;
  media: Connection<Media>;
  variants: Connection<{
    id: string;
    inventoryPolicy: "CONTINUE" | "DENY";
    inventoryItem: { tracked: boolean };
    sellableOnlineQuantity: number;
    source: { value: string } | null;
    availability: { value: string } | null;
    syncedPrice?: { jsonValue: { regular: number; price: number } } | null;
    manualPrice?: { jsonValue: boolean } | null;
    manualSku?: { jsonValue: boolean } | null;
    manualStock?: { jsonValue: boolean } | null;
    price: string;
    compareAtPrice: string | null;
    sku: string;
    selectedOptions: { name: string; value: string }[];
    media: Connection<{ id: string }>;
  }>;
};
const variantFields = `id sku price compareAtPrice inventoryPolicy inventoryItem{tracked} sellableOnlineQuantity selectedOptions{name value} media(first:1){nodes{id}}
      source:metafield(namespace:"ahim_supplier",key:"variant_id"){value} availability:metafield(namespace:"ahim_supplier",key:"source_availability"){value}
      syncedPrice:metafield(namespace:"ahim_supplier",key:"synced_price"){jsonValue}
      manualPrice:metafield(namespace:"ahim_admin",key:"manual_price"){jsonValue}
      manualSku:metafield(namespace:"ahim_admin",key:"manual_sku"){jsonValue}
      manualStock:metafield(namespace:"ahim_admin",key:"manual_stock"){jsonValue}`;
const draftPage = "pageInfo{hasNextPage endCursor}";
const mediaFields = "id status alt ... on MediaImage{image{url}}";

export async function readDraft(identifier: { id: string } | { handle: string }) {
  const { productByIdentifier } = await adminGraphQL<{ productByIdentifier: SupplierShopifyProduct | null }>(
    `query VerifySupplierDraft($identifier:ProductIdentifierInput!){
    productByIdentifier(identifier:$identifier){id status title vendor tags description source:metafield(namespace:"ahim_supplier",key:"product_id"){value}
    manualTitle:metafield(namespace:"ahim_admin",key:"manual_title"){jsonValue}
    manualDescription:metafield(namespace:"ahim_admin",key:"manual_description"){jsonValue}
    manualVariations:metafield(namespace:"ahim_admin",key:"manual_variations"){jsonValue}
    collections(first:40){${draftPage} nodes{id}} media(first:40){${draftPage} nodes{${mediaFields}}}
    variants(first:50){${draftPage} nodes{${variantFields}}}}}`,
    { identifier },
  );
  if (!productByIdentifier) return null;
  const { id, collections, media, variants } = productByIdentifier;
  await completeDraftConnection(id, "collections", collections, "id");
  await completeDraftConnection(id, "media", media, mediaFields);
  await completeDraftConnection(id, "variants", variants, variantFields);
  return productByIdentifier;
}

async function completeDraftConnection<T>(
  id: string, field: "collections" | "media" | "variants", connection: Connection<T>, fields: string,
) {
  let page = connection.pageInfo;
  const cursors = new Set<string>();
  while (page?.hasNextPage) {
    const after = page.endCursor;
    if (!after || cursors.has(after)) throw new Error("Shopify לא השלימה את קריאת הטיוטה.");
    cursors.add(after);
    const { product } = await adminGraphQL<{ product: { next: Connection<T> } | null }>(
      `query MoreSupplierDraftData($id:ID!,$after:String!){product(id:$id){
        next:${field}(first:50,after:$after){${draftPage} nodes{${fields}}}}}`,
      { id, after },
    );
    if (!product) throw new Error("טיוטת הספק השתנתה בזמן הקריאה.");
    connection.nodes.push(...product.next.nodes);
    page = product.next.pageInfo;
  }
}

export async function importDraft(row: Preview, collectionIds: string[], preview = row.snapshot, percent?: number) {
  if (isWorkerCarhartt(row.snapshot, preview.brand, row.draft_snapshot?.brand)) throw new Error(workerCarharttMessage);
  if (row.review_state === "ignored") throw new Error(supplierImportExcluded);
  if (row.scan_error && !row.shopify_product_id) throw new Error(row.scan_error);
  let p = preview;
  if (!row.shopify_product_id && /^(www\.)?worker\.co\.il$/.test(productDomain(preview))) {
    const { previews, getPreview, savePreview } = await import("./storage");
    if (!p.workerFamily) {
      const { getSite } = await import("./sites");
      const { readShopifyProduct } = await import("./shopify-source");
      const { sourceReader } = await import("./public-source");
      const site = await getSite(productDomain(p));
      if (site.categories.some(c => c.handle?.startsWith("sibling-c-") && row.category_ids.includes(c.id))) {
        const family = await readShopifyProduct(await sourceReader(site.domain),site.domain,p.id,site.currency!,[],site.categories);
        if (family.workerFamily) {
          if (isWorkerCarhartt(family)) throw new Error(workerCarharttMessage);
          const anchor = await getPreview(site.domain,family.id);
          if (anchor?.shopify_product_id || anchor?.review_state === "ignored" || anchor?.import_token)
            throw new Error("הדגם כבר מקושר, מוחרג או בתהליך ייבוא.");
          if (anchor && anchor.source_id !== row.source_id && (anchor.manual_price !== row.manual_price ||
              anchor.collection_ids.length && !anchor.collection_ids.every(id => collectionIds.includes(id))))
            throw new Error("לצבע הראשי יש מחיר או שיוך שונים. יש לבחור את הדגם המאוחד בקטלוג.");
          await savePreview(family);
          const updated = await getPreview(site.domain,family.id);
          if (!updated || updated.shopify_product_id || updated.review_state === "ignored" || updated.scan_error)
            throw new Error("מצב הדגם השתנה בזמן הייבוא. רעננו את הקטלוג.");
          p = pricedProduct({...family,brand:preview.brand},percent ?? site.percent,row.manual_price);
          row = updated;
        }
      }
    }
    if (p.workerFamily) {
      const linked = await previews(productDomain(p), { source_id: "in.(" + p.workerFamily.members.join(",") + ")",
        shopify_product_id: "not.is.null", select: "source_id", limit: "1" });
      if (linked.length) throw new Error("לדגם כבר קיים מוצר מקושר בחנות.");
    }
  }
  const collections = await manualCollections();
  if (!collectionIds.length || collectionIds.some((id) => !collections.some((c) => c.id === id)))
    throw new Error("יש לבחור אוסף ידני קיים.");
  const known = row.shopify_product_id?.startsWith("gid://shopify/Product/") ? row.shopify_product_id : null;
  let draft = await readDraft(known ? { id: known } : { handle: supplierHandle(p) });
  if (draft && row.draft_snapshot) {
    p = row.draft_snapshot;
    collectionIds = row.collection_ids;
  }
  if (known && !draft) throw new Error("הטיוטה המקושרת אינה קיימת עוד. יש לבדוק אותה בשופיפיי.");
  if (!draft) {
    p = originalPriceSnapshot(p);
    const modelSku = p.domain === outlineDomain ? outlineModelSku(p.id, p.title) : undefined;
    if (modelSku) p = { ...p, variants: p.variants.map(variant => ({ ...variant, sku: modelSku })) };
    const token = await reserveDraft(row, p, collectionIds);
    const id = await createDraft(p, collectionIds, !row.import_token ? row.collection_ids.find(id => collectionIds.includes(id)) : undefined);
    await saveDraftId(row, id, token, collectionIds, p);
    draft = await readDraft({ id });
  } else if (
    !known &&
    draft.source?.value === p.id &&
    draft.tags.includes("supplier:" + supplierKey(productDomain(p)))
  ) {
    await saveDraftId(row, draft.id, row.import_token, collectionIds, p);
  }
  if (!draft || draft.source?.value !== p.id || draft.status !== "DRAFT")
    throw new Error("מוצר היעד אינו טיוטה מקושרת של הספק.");
  for (
    let attempt = 0;
    attempt < 5 && draft.media.nodes.some((m) => ["UPLOADED", "PROCESSING"].includes(m.status));
    attempt++
  ) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const refreshed = await readDraft({ id: draft.id });
    if (refreshed) draft = refreshed;
  }
  verifyDraft(draft, p, collectionIds);
  await saveVerification(row, draft.id, collectionIds);
  return {
    url: `https://${shopDomain()}/admin/products/${draft.id.split("/").pop()}`,
    id: draft.id,
    sourceId: row.source_id,
    images: draft.media.nodes.length,
    variants: draft.variants.nodes.length,
  };
}

export async function repairImportedSalePrices(row: Preview, product: SupplierShopifyProduct, token: string) {
  const approved = row.draft_snapshot;
  const legacy = row.manual_price === null ? approved?.variants.filter(variant => variant.regular > variant.price) : undefined;
  if (!approved || !legacy?.length) return { product, snapshot: approved };
  if (product.id !== row.shopify_product_id || product.source?.value !== row.source_id ||
    !product.tags.includes("supplier:" + row.supplier)) throw new Error("לא ניתן לאמת את הקישור בין המוצר לספק.");

  const bySource = new Map(product.variants.nodes.map(variant => [variant.source?.value, variant]));
  if (bySource.size !== product.variants.nodes.length) throw new Error("התאמת הווריאציות למוצר הספק אינה חד־משמעית.");
  const updates = legacy.flatMap(expected => {
    const variant = bySource.get(expected.id);
    const price = expected.regular.toFixed(2);
    if (!variant) throw new Error("חסרה וריאציה מקושרת ב־Shopify.");
    if (variant.manualPrice?.jsonValue === true) return [];
    if (variant.compareAtPrice === null && Number(variant.price) === Number(price)) return [];
    // Only update prices that still match the prices approved by the old import.
    if (Number(variant.price) !== expected.price || Number(variant.compareAtPrice) !== expected.regular)
      throw new Error("המחיר ב־Shopify השתנה מאז הייבוא. יש לבדוק אותו ידנית.");
    return [{ id: variant.id, price, compareAtPrice: null }];
  });
  if (updates.length) {
    type Price = { id: string; price: string; compareAtPrice: string | null };
    const { productVariantsBulkUpdate } = await adminGraphQL<{
      productVariantsBulkUpdate: { productVariants: Price[] | null; userErrors: { message: string }[] };
    }>("mutation RestoreRegularSupplierPrices($id:ID!,$variants:[ProductVariantsBulkInput!]!) {" +
      "productVariantsBulkUpdate(productId:$id,variants:$variants,allowPartialUpdates:false) {" +
      "productVariants{id price compareAtPrice} userErrors{message}}}",
      { id: product.id, variants: updates });
    checkErrors(productVariantsBulkUpdate.userErrors);
    const verified = new Map(productVariantsBulkUpdate.productVariants?.map(variant => [variant.id, variant]));
    if (!updates.every(update => {
      const variant = verified.get(update.id);
      return !!variant && variant.compareAtPrice === null && Number(variant.price) === Number(update.price);
    })) throw new Error("Shopify טרם אישרה את תיקון כל המחירים.");
    product = { ...product, variants: { ...product.variants, nodes: product.variants.nodes.map(variant =>
      ({ ...variant, ...verified.get(variant.id) })) } };
  }
  const snapshot = originalPriceSnapshot(approved);
  await saveCorrectedDraftPrices(row, token, snapshot);
  return { product, snapshot };
}

export async function repairMissingDraftBrand(
  row: Preview, product: SupplierShopifyProduct, token: string, fresh: SupplierProduct,
) {
  const approved = row.draft_snapshot;
  if (!approved || productBrand(approved) || product.status !== "DRAFT") return { product, snapshot: approved };
  const brand = detectSupplierBrand(fresh, "").name;
  if (!brand) throw new Error("לא נמצא מותג חד־משמעי בנתוני הספק. יש לבדוק את המותג לפני הפרסום.");
  if (product.id !== row.shopify_product_id || product.source?.value !== row.source_id ||
    !product.tags.includes("supplier:" + row.supplier)) throw new Error("לא ניתן לאמת את הקישור בין המוצר לספק.");
  if (product.vendor && product.vendor !== brand && !/^(?:ahim cohen[n]?|האחים כהן(?: – ביגוד והלבשה)?)$/i.test(product.vendor.trim()))
    throw new Error("המותג ב־Shopify שונה מהמותג שנמצא בנתוני הספק. יש לבדוק את הטיוטה.");
  if (product.vendor !== brand || !product.tags.includes(brand)) {
    type Updated = Pick<SupplierShopifyProduct, "id" | "vendor" | "tags">;
    const { productUpdate } = await adminGraphQL<{
      productUpdate: { product: Updated | null; userErrors: { message: string }[] };
    }>(
      "mutation RepairSupplierDraftBrand($product:ProductUpdateInput!){productUpdate(product:$product){product{id vendor tags} userErrors{message}}}",
      { product: { id: product.id, vendor: brand, tags: [...new Set([...product.tags, brand])] } },
    );
    checkErrors(productUpdate.userErrors);
    const updated = productUpdate.product;
    if (!updated || updated.id !== product.id || updated.vendor !== brand || !updated.tags.includes(brand))
      throw new Error("Shopify טרם אישרה את תיקון המותג.");
    product = { ...product, ...updated };
  }
  const snapshot = { ...approved, brand };
  await saveCorrectedDraftBrand(row, token, snapshot);
  return { product, snapshot };
}

export function verifyDraft(
  draft: SupplierShopifyProduct,
  p: SupplierProduct,
  collectionIds: string[],
  checkAvailability = true,
) {
  if (
    (draft.manualTitle?.jsonValue !== true && draft.title !== p.title) ||
    draft.vendor !== productBrand(p) ||
    (!!productBrand(p) && !draft.tags.includes(productBrand(p))) ||
    (draft.manualDescription?.jsonValue !== true && p.description.some((line) => !draft.description.includes(line))) ||
    collectionIds.some((id) => !draft.collections.nodes.some((c) => c.id === id))
  ) {
    throw new Error("פרטי הטיוטה או השיוך לאוספים שונים מהתצוגה המקדימה.");
  }
  const media = draft.media.nodes;
  if (
    media.length !== p.images.length ||
    p.images.some((url, i) => !media.some((m) => m.alt === supplierImageAlt(p, url, i))) ||
    media.some((m) => m.status !== "READY" || !m.image?.url)
  ) {
    throw new Error("הטיוטה נשמרה. יש לבדוק שוב את קליטת התמונות בשופיפיי.");
  }
  if (draft.variants.nodes.length !== p.variants.length) throw new Error("מספר הווריאציות בטיוטה שונה מהמקור.");
  for (const v of p.variants) {
    const result = draft.variants.nodes.find((item) => item.source?.value === v.id);
    const alt = supplierImageAlt(p, v.image, p.images.indexOf(v.image));
    const image = media.find((m) => m.alt === alt);
    if (
      !result ||
      !image ||
      result.media.nodes[0]?.id !== image.id ||
      (result.manualSku?.jsonValue !== true && (result.sku || "") !== v.sku) ||
      (result.manualPrice?.jsonValue !== true && (Number(result.price) !== v.price ||
        Number(result.compareAtPrice) !== (v.regular > v.price ? v.regular : 0))) ||
      (checkAvailability && result.availability?.value !== (v.available ? "in_stock" : "out_of_stock")) ||
      result.selectedOptions.length !== Object.keys(v.options).length ||
      result.selectedOptions.some((o) => v.options[o.name] !== o.value)
    ) {
      throw new Error(`פרטי וריאציה ${v.id} בטיוטה שונים מהמקור.`);
    }
  }
}
