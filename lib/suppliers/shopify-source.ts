import "server-only";
import { canonicalBrandName } from "@/lib/brands";
import { catalogPrice, publicMediaUrl, SupplierProductUnavailable, type SourceCategory, type ShopifyIndex, type Site } from "./catalog-model";
import type { SupplierProduct, SupplierVariant } from "./redback";
import { sourceReader } from "./public-source";

type Reader = Awaited<ReturnType<typeof sourceReader>>;
type PageInfo = { hasNextPage: boolean; endCursor: string | null };
type Connection<T> = { nodes: T[]; pageInfo: PageInfo };
type Money = { amount: string; currencyCode: string };
const pageInfo = "pageInfo { hasNextPage endCursor }";
export const isWorker = (domain: string) => /^(?:www\.)?worker\.co\.il$/i.test(domain);
const workerGroupPattern = /^sibling-c-([a-z0-9_-]+)$/i;

async function query(read: Reader, document: string, variables: Record<string, unknown>) {
  const { data } = await read("/api/2026-10/graphql.json", { query: document, variables });
  if (data?.errors?.length || !data?.data) throw new Error("ממשק הקטלוג הציבורי של Shopify לא החזיר תשובה מלאה.");
  return data.data;
}
function numericId(gid: string, kind: string) {
  const prefix = "gid://shopify/" + kind + "/";
  if (typeof gid !== "string" || !gid.startsWith(prefix) || !/^\d+$/.test(gid.slice(prefix.length)))
    throw new Error("מזהה מקור לא תקין.");
  return gid.slice(prefix.length);
}
function nextCursor<T>(connection: Connection<T>, previous: string | null) {
  if (!Array.isArray(connection?.nodes) || typeof connection.pageInfo?.hasNextPage !== "boolean")
    throw new Error("רשימת המקור חלקית.");
  if (!connection.pageInfo.hasNextPage) return null;
  const cursor = connection.pageInfo.endCursor;
  if (!cursor || cursor === previous || !connection.nodes.length) throw new Error("עימוד הקטלוג לא התקדם.");
  return cursor;
}
export async function discoverShopify(read: Reader) {
  const categories: SourceCategory[] = [];
  let after: string | null = null;
  let currency: string;
  do {
    const data = await query(read,`query SupplierCollections($after:String) {
      localization { country { currency { isoCode } } }
      collections(first:100,after:$after) { nodes { id title handle } ${pageInfo} }
    }`,{after});
    currency = data.localization?.country?.currency?.isoCode;
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error("לא ניתן לזהות את מטבע הספק.");
    after = nextCursor(data.collections, after);
    for (const c of data.collections.nodes) categories.push({
      id:numericId(c.id,"Collection"), parent:"0", handle:c.handle, name:c.title, count:-1
    });
  } while (after);
  return { platform:"shopify" as const, currency, categories };
}

export async function indexShopifyPage(read: Reader, site: Site) {
  // Older full pulls completed the product list before moving on to collections.
  // Their saved product IDs are ready to use as soon as the new worker resumes.
  if (site.pull_all && site.index_group > 0) return { phase: "catalog" as const, source_cursor: null };
  const groups: (SourceCategory | null)[] = site.pull_all
    ? [null] : site.categories.filter(c => site.selection.includes(c.id));
  if (!groups.length) return { phase: "catalog" as const };
  const group = groups[site.index_group];
  if (group === undefined) throw new Error("רשימת האוספים השתנתה במהלך המשיכה.");
  const after = site.index_page > 1 ? site.source_cursor : null;
  const fields = `products(first:100,after:$after,sortKey:ID){ nodes{id title handle featuredImage{url}} ${pageInfo} }`;
  const data = group ? await query(read,`query Group($id:ID!, $after:String){ collection(id:$id){ ${fields} } }`,
    {id:"gid://shopify/Collection/"+group.id,after}) :
    await query(read,`query All($after:String){ ${fields} }`,{after});
  const connection = group ? data.collection?.products : data.products;
  const cursor = nextCursor(connection,after);
  const index: ShopifyIndex = { ...site.source_index };
  for (const p of connection.nodes) {
    const id = numericId(p.id,"Product");
    const entry = index[id] || {handle:p.handle, categories:[]};
    if (typeof p.title === "string" && p.title.trim()) entry.title = p.title;
    const image = reviewImage(p.featuredImage?.url, site.domain);
    if (image) entry.image = image;
    if (group && !entry.categories.includes(group.id)) entry.categories.push(group.id);
    index[id] = entry;
  }
  const index_group = site.index_group + (cursor ? 0 : 1);
  return { source_index:index, index_group, index_page:cursor ? site.index_page+1 : 1, source_cursor:cursor,
    phase:index_group >= groups.length ? "catalog" as const : "index" as const };
}

type SourceVariant = {id:string; sku:string|null; availableForSale:boolean; currentlyNotInStock:boolean;
  price:Money; compareAtPrice:Money|null; selectedOptions:{name:string;value:string}[]; image:{url:string}|null};
function workerModel(domain: string, tags: unknown) {
  if (!isWorker(domain) || !Array.isArray(tags)) return;
  const models = new Set(tags.flatMap(tag => /^c-([a-z0-9_-]+)$/i.exec(String(tag).trim())?.[1] ?? []));
  return models.size === 1 ? [...models][0] : undefined;
}
const productFields = `id title handle vendor description productType requiresSellingPlan tags options { name values }
  variants(first:100,after:$variants) @include(if:$getVariants) {
    nodes { id sku availableForSale currentlyNotInStock selectedOptions{name value} price{amount currencyCode}
      compareAtPrice{amount currencyCode} image{url} } ${pageInfo}
  }
  images(first:100,after:$images) @include(if:$getImages) { nodes{url} ${pageInfo} }`;
function imageUrl(value: string, domain: string) {
  return publicMediaUrl(value, "https://" + domain);
}

function reviewImage(value: string | undefined, domain: string) {
  if (!value) return;
  try { return imageUrl(value, domain); } catch { return undefined; }
}

export async function shopifyReviewImages(read: Reader, domain: string, ids: string[]) {
  const { nodes } = await query(read, `query ReviewImages($ids:[ID!]!) {
    nodes(ids:$ids) { ... on Product { id featuredImage { url } } }
  }`, { ids: ids.map(id => "gid://shopify/Product/" + id) });
  const images: Record<string, string> = {};
  for (const product of nodes) {
    if (!product?.featuredImage?.url) continue;
    const id = numericId(product.id, "Product");
    if (!ids.includes(id)) continue;
    const image = reviewImage(product.featuredImage.url, domain);
    if (image) images[id] = image;
  }
  return images;
}

async function readSingleProduct(read:Reader, domain:string, id:string, currency:string, categories:SourceCategory[],
  sourceCategories?: SourceCategory[], firstPage?: Record<string, any>):Promise<SupplierProduct> {
  const variants: SupplierVariant[] = [], images = new Set<string>();
  const categoryIds = new Set(categories.map(c => c.id));
  let vc:string|null=null, ic:string|null=null, cc:string|null=null, getVariants=true, getImages=true, getCategories=!!sourceCategories;
  let result: SupplierProduct;
  function price(money:Money) {
    if (money?.currencyCode !== currency || !/^\d+(\.\d+)?$/.test(money.amount) || !Number.isFinite(Number(money.amount)))
      throw new Error("לא ניתן לאמת את מחיר המוצר במטבע הספק.");
    return Number(money.amount);
  }
  do {
    const p: Record<string, any> = firstPage ?? (await query(read,`query SupplierProduct($id:ID!, $variants:String, $images:String, $categories:String,
      $getVariants:Boolean!, $getImages:Boolean!, $getCategories:Boolean!){ product(id:$id){${productFields}
      collections(first:100,after:$categories) @include(if:$getCategories) {nodes{id} ${pageInfo}} } }`,
      {id:"gid://shopify/Product/"+id,variants:vc,images:ic,categories:cc,getVariants,getImages,getCategories})).product;
    firstPage = undefined;
    if (p === null) throw new SupplierProductUnavailable("הספק הוריד את המוצר מהאתר שלו.");
    if (!p || numericId(p.id,"Product") !== id || p.requiresSellingPlan || !p.handle || !p.options?.length)
      throw new Error("זהות המוצר או אפשרות הרכישה לא אומתה.");
    if (getImages) {
      ic = nextCursor(p.images,ic);
      for (const i of p.images.nodes) images.add(imageUrl(i.url, domain));
      getImages = !!ic;
    }
    if (getCategories) {
      cc = nextCursor(p.collections, cc);
      for (const item of p.collections.nodes) categoryIds.add(numericId(item.id, "Collection"));
      getCategories = !!cc;
    }
    const model = workerModel(domain, p.tags);
    if (getVariants) {
      vc = nextCursor(p.variants,vc);
      for (const v of p.variants.nodes as SourceVariant[]) {
        if (typeof v.availableForSale !== "boolean" || typeof v.currentlyNotInStock !== "boolean" ||
          v.selectedOptions?.length !== p.options.length ||
          !p.options.every((o:{name:string;values:string[]})=>v.selectedOptions.some(s=>s.name===o.name && o.values.includes(s.value))))
          throw new Error("לא ניתן לאמת את הזמינות או האפשרויות של וריאציה.");
        const src = v.image ? imageUrl(v.image.url, domain) : "";
        const original = catalogPrice(price(v.price), price(v.compareAtPrice || v.price));
        variants.push({ id:numericId(v.id,"ProductVariant"),sku:model || v.sku || "",
          options:Object.fromEntries(v.selectedOptions.map(s=>[s.name,s.value])), available:v.availableForSale && !v.currentlyNotInStock,
          price:original,regular:original,image:src });
      }
      getVariants = !!vc;
    }
    result = {id, domain, platform:"shopify", url:"https://"+domain+"/products/"+encodeURIComponent(decodeURIComponent(p.handle)),
      title:p.title, brand:canonicalBrandName(p.vendor || "") || "", currency, ...(p.productType?.trim() ? { productType: p.productType.trim() } : {}),
      attributes:p.options.map((o:{name:string;values:string[]})=>({name:o.name,values:o.values})),
      description:[p.description].filter(Boolean),categoryIds:categories.map(c=>c.id),category:categories.map(c=>c.name).join(" · "),images:[],variants};
  } while (getImages || getVariants || getCategories);
  if (sourceCategories) {
    const matched = sourceCategories.filter(c => categoryIds.has(c.id));
    result.categoryIds = matched.map(c => c.id);
    result.category = matched.map(c => c.name).join(" · ");
  }
  if (!images.size || !variants.length || new Set(variants.map(v=>v.id)).size !== variants.length ||
      new Set(variants.map(v=>JSON.stringify(Object.entries(v.options).sort()))).size !== variants.length)
    throw new Error("רשימת התמונות או הווריאציות אינה מלאה.");
  const firstImage = images.values().next().value!;
  for (const v of variants) { v.image ||= firstImage; images.add(v.image); }
  result.images = [...images];
  return result;
}
export function groupWorkerProducts(handle: string, members: SupplierProduct[], swatches = new Map<string,string>()) {
  const model = workerGroupPattern.exec(handle)?.[1];
  if (!model || !members.length) throw new Error("קבוצת הצבעים של Worker חסרה.");
  const products = [...members].sort((a,b) => a.id.length - b.id.length || a.id.localeCompare(b.id));
  const first = products[0];
  const galleries: Record<string, string[]> = {};
  const variants: SupplierVariant[] = [];
  const axes = (p: SupplierProduct) => Object.keys(p.variants[0].options).filter(k => k !== "Title").sort();
  const names = axes(first);
  let title = "";
  for (const p of products) {
    const match = /^(.*)\s+[-–—]\s+(.+)$/.exec(p.title);
    const color = match?.[2].trim() || swatches.get(p.id);
    if (!color || p.brand !== first.brand ||
        p.currency !== first.currency || JSON.stringify(axes(p)) !== JSON.stringify(names) ||
        Object.hasOwn(galleries, color) || names.some(k => /colou?r|צבע/i.test(k))) {
      throw new Error("לא ניתן לזהות באופן חד־משמעי את הצבעים והאפשרויות בדגם " + model);
    }
    title ||= match?.[1].trim() || p.title.replace(color, "").replace(/\s+/g," ").trim();
    galleries[color] = p.images;
    for (const v of p.variants) {
      if (v.options.Title && v.options.Title !== "Default Title") throw new Error("אפשרות מקור לא מוכרת בדגם " + model);
      variants.push({...v, options: { "צבע": color, ...Object.fromEntries(names.map(k => [k, v.options[k]])) }});
    }
  }
  if (new Set(variants.map(v => v.id)).size !== variants.length ||
      new Set(variants.map(v => JSON.stringify(v.options))).size !== variants.length) throw new Error("וריאציה כפולה בדגם " + model);
  return { ...first, title: title + " · דגם " + model, variants,
    images: [...new Set(products.flatMap(p => p.images))], categoryIds: [...new Set(products.flatMap(p => p.categoryIds ?? []))],
    category: [...new Set(products.flatMap(p => p.category.split(" · ")).filter(Boolean))].join(" · "),
    attributes: ["צבע", ...names].map(name => ({name, values: [...new Set(variants.map(v => v.options[name]))]})),
    workerFamily: {handle, members: products.map(p => p.id), galleries} };
}

async function readWorkerFamily(read: Reader, domain: string, id: string, currency: string, handle: string,
  categories: SourceCategory[], sourceCategories?: SourceCategory[]) {
  const members: SupplierProduct[] = [];
  let after: string | null = null;
  do {
    const data = await query(read, `query WorkerColors($handle:String!,$after:String,$variants:String,$images:String,
      $getVariants:Boolean!,$getImages:Boolean!){collection(handle:$handle){handle products(first:4,after:$after){
        nodes{${productFields} collections(first:100){nodes{id} ${pageInfo}}} ${pageInfo}}}}`,
      {handle, after, variants:null, images:null, getVariants:true, getImages:true});
    if (data.collection?.handle !== handle) throw new Error("קבוצת הדגם חסרה באתר Worker.");
    const page = data.collection.products;
    after = nextCursor(page, after);
    for (const node of page.nodes) members.push(await readSingleProduct(read, domain, numericId(node.id,"Product"), currency,
      categories, sourceCategories, node));
  } while (after);
  if (!members.some(p => p.id === id)) throw new Error("הפריט אינו חבר בקבוצת הדגם של Worker.");
  const swatches = new Map<string,string>();
  if (members.every(p => !/\s+[-–—]\s+/.test(p.title))) {
    const { HEX } = await import("../colors");
    const stems = new Set<string>();
    for (const p of members) {
      const words = p.title.trim().split(/\s+/);
      const colors = words.filter(word => Object.hasOwn(HEX, word));
      if (colors.length !== 1) break;
      swatches.set(p.id,colors[0]);
      stems.add(words.filter(word => word !== colors[0]).join(" "));
    }
    if (stems.size !== 1 || swatches.size !== members.length) swatches.clear();
  }
  return groupWorkerProducts(handle, members, swatches);
}

const familiesByReader = new WeakMap<Reader, Map<string, SupplierProduct>>();

export async function readShopifyProduct(read:Reader, domain:string, id:string, currency:string, categories:SourceCategory[],
  sourceCategories?: SourceCategory[]) {
  const cached = familiesByReader.get(read)?.get(id);
  if (cached) return cached;
  const p = await readSingleProduct(read, domain, id, currency, categories, sourceCategories);
  const groups = isWorker(domain) ? sourceCategories?.filter(c => c.handle && workerGroupPattern.test(c.handle) && p.categoryIds?.includes(c.id)) : [];
  if (groups && groups.length > 1) throw new Error("לפריט משויכים כמה דגמים ב־Worker.");
  const handle = groups?.[0]?.handle;
  if (!handle) return p;
  const family = await readWorkerFamily(read,domain,id,currency,handle,[],sourceCategories);
  const cache = familiesByReader.get(read) ?? new Map<string, SupplierProduct>();
  for (const member of family.workerFamily.members) cache.set(member, family);
  familiesByReader.set(read, cache);
  return family;
}

export async function rescanShopify(p: SupplierProduct) {
  const read = await sourceReader(p.domain!);
  const fresh = p.workerFamily && isWorker(p.domain!) ? await readWorkerFamily(read,p.domain!,p.id,p.currency!,p.workerFamily.handle,[]) :
    await readSingleProduct(read,p.domain!,p.id,p.currency!,[]);
  if (p.workerFamily && fresh.id !== p.id) throw new Error("זהות המוצר הראשי של הדגם השתנתה.");
  return {...fresh,category:p.category,categoryIds:p.categoryIds};
}
