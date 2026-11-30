import type { Category, Product, VariantChoice } from "./catalog";

type Snapshot = { categories: Category[]; products: Product[] };
type WireId = string | number;
type WireChoice = [id: WireId, color: number, size: number, price: number, available: boolean, image: number | null, sku: string | null,
  optionsLabel?: number | null, sourceVariantId?: WireId | null, offerPrice?: number | null, checkoutPrice?: number | null];
type WireProduct = Omit<Product, "imgs" | "choices" | "colorGalleries" | "shopifyProductId"> & {
  imgs?: number[]; choices?: WireChoice[]; colorGalleries?: Record<string, number[]>; shopifyProductId?: WireId;
};
export type CatalogWire = { categories: Category[]; strings: string[]; products: WireProduct[] };

const shopifyCdn = "https://cdn.shopify.com/s/files/1/0863/4017/4130/files/";
const cdnMark = "\u0001";
const variantGid = "gid://shopify/ProductVariant/";
const productGid = "gid://shopify/Product/";

const packId = (id: string, prefix: string): WireId => {
  const rest = id.startsWith(prefix) ? id.slice(prefix.length) : "";
  return /^(0|[1-9]\d{0,14})$/.test(rest) ? Number(rest) : id;
};
const unpackId = (id: WireId, prefix: string) => typeof id === "number" ? prefix + id : id;

// Product pages receive the full description from the server. The browser only
// needs the lines quantityOffer() reads to recognise a pack ("חבילה ...").
const packDescription = (desc: string[]) => desc.filter((line) => /^\s*חביל[הת]/.test(line));

// Repeated variant photos/colors/sizes are sent once, without dropping details
// needed by search, filters, quick-add, saved carts or product galleries.
export function packCatalog(catalog: Snapshot): CatalogWire {
  const strings: string[] = [];
  const indices = new Map<string, number>();
  const intern = (value: string) => {
    const known = indices.get(value);
    if (known !== undefined) return known;
    const index = strings.length;
    strings.push(value.startsWith(shopifyCdn) ? cdnMark + value.slice(shopifyCdn.length) : value);
    indices.set(value, index);
    return index;
  };
  return {
    categories: catalog.categories,
    strings,
    products: catalog.products.map(({ imgs, choices, colorGalleries, shopifyProductId, desc, ...product }) => {
      const packedDesc = desc && packDescription(desc);
      return {
        ...product,
        ...(shopifyProductId === undefined ? {} : { shopifyProductId: packId(shopifyProductId, productGid) }),
        ...(packedDesc?.length ? { desc: packedDesc } : {}),
        ...(imgs === undefined ? {} : { imgs: imgs.map(intern) }),
        ...(colorGalleries === undefined ? {} : { colorGalleries: Object.fromEntries(Object.entries(colorGalleries).map(([color, urls]) => [color, urls.map(intern)])) }),
        ...(choices === undefined ? {} : { choices: choices.map((choice) => {
          const encoded: WireChoice = [packId(choice.id, variantGid), intern(choice.color), intern(choice.size), choice.price, choice.available,
            choice.image === undefined ? null : intern(choice.image), choice.sku ?? null];
          if (choice.optionsLabel || choice.sourceVariantId) encoded[7] = choice.optionsLabel ? intern(choice.optionsLabel) : null;
          if (choice.sourceVariantId) encoded[8] = packId(choice.sourceVariantId, variantGid);
          if (choice.offerPrice != null || choice.checkoutPrice != null) {
            encoded[7] ??= null;
            encoded[8] ??= null;
            if (choice.offerPrice != null) encoded[9] = choice.offerPrice;
            if (choice.checkoutPrice != null) encoded[10] = choice.checkoutPrice;
          }
          return encoded;
        }) }),
      };
    }),
  };
}

export function unpackCatalog(catalog: CatalogWire): Snapshot {
  const strings = catalog.strings.map((value) => value.startsWith(cdnMark) ? shopifyCdn + value.slice(1) : value);
  return {
    categories: catalog.categories,
    products: catalog.products.map(({ imgs, choices, colorGalleries, shopifyProductId, ...product }) => ({
      ...product,
      ...(shopifyProductId === undefined ? {} : { shopifyProductId: unpackId(shopifyProductId, productGid) }),
      ...(imgs === undefined ? {} : { imgs: imgs.map((index) => strings[index]) }),
      ...(colorGalleries === undefined ? {} : { colorGalleries: Object.fromEntries(Object.entries(colorGalleries).map(([color, urls]) => [color, urls.map((index) => strings[index])])) }),
      ...(choices === undefined ? {} : { choices: choices.map(([id, color, size, price, available, image, sku, optionsLabel, sourceVariantId, offerPrice, checkoutPrice]): VariantChoice => ({
        id: unpackId(id, variantGid), color: strings[color], size: strings[size], price, available,
        ...(image === null ? {} : { image: strings[image] }),
        ...(sku === null ? {} : { sku }),
        ...(optionsLabel == null ? {} : { optionsLabel: strings[optionsLabel] }),
        ...(sourceVariantId == null ? {} : { sourceVariantId: unpackId(sourceVariantId, variantGid) }),
        ...(typeof offerPrice === "number" ? { offerPrice } : {}),
        ...(typeof checkoutPrice === "number" ? { checkoutPrice } : {}),
      })) }),
    })),
  };
}
