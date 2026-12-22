import { createHash } from "node:crypto";
import { brandByName, canonicalBrandName } from "./brands";
import { productSubcategories, type Category, type Product } from "./catalog";
import { storefrontProductPath, storefrontUrl } from "./storefront-seo";

// One stable, whole-word filter per category, even when names overlap or
// products belong to several departments. Meta custom labels allow 100 chars.
export function metaCategoryCode(parent: string, sub = "") {
  return "hc" + createHash("sha256").update(JSON.stringify([parent, sub])).digest("hex").slice(0, 8);
}

// Brand filters live in custom_label_3, independently of category membership.
export function metaBrandCode(brand: string) {
  return "hb" + createHash("sha256").update(brand.toLowerCase()).digest("hex").slice(0, 8);
}

function field(value: string) {
  const text = value.replace(/[\u0000-\u001f]+/g, " ").trim();
  return /[",]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function label(names: string[]) {
  return [...new Set(names)].join(" / ").slice(0, 100);
}

// Use the exported amounts in agorot. Round down to avoid overstating a saving.
function discountLabel(regular: number, selling: number) {
  const basisPoints = Math.floor((regular - selling) * 10000 / regular);
  return basisPoints > 0 ? `${basisPoints / 100}%` : "";
}

export function metaCatalogCsv({ products, categories }: { products: Product[]; categories: Category[] }) {
  const rows = ["id,title,description,availability,condition,price,sale_price,link,image_link,brand,product_type,custom_label_0,custom_label_1,custom_label_2,custom_label_3,custom_label_4"];
  const seen = new Set<string>();
  for (const product of products) {
    const id = product.shopifyProductId?.match(/^gid:\/\/shopify\/Product\/(\d+)$/)?.[1];
    if (!id || seen.has(id) || product.bundleSourceId || /^ahim-(kit|bundle)-/.test(product.id)) continue;

    const paths = categories.flatMap(category => {
      if (!(product.cats ?? [product.cat]).includes(category.id)) return [];
      const assigned = productSubcategories(product, category.id);
      return [{ category, subs: category.subs.filter(sub => assigned.includes(sub)) }];
    });
    // A standalone product on a brand page may have no collection yet.
    const brand = canonicalBrandName(product.brand);
    if (!paths.length && !(product.cat === "shop" && brandByName(brand))) continue;

    // Match the default product page, with a single catalog card per product.
    const available = product.choices?.filter(v => v.available && v.price > 0) ?? [];
    const selected = available.find(v => v.color === product.colors[0]) ?? available[0];
    const item = selected ?? product;
    const price = item.price;
    const photo = selected?.image || product.imgs?.[0];
    const image = photo?.startsWith("/media/face-reviews/") ? storefrontUrl(photo) : photo;
    if (!product.name.trim() || !image?.startsWith("https://") || !Number.isFinite(price) || price <= 0) continue;
    // Product-level sale data can belong to a different color or size.
    const compare = selected ? selected.compareAtPrice : product.was;
    const regular = compare != null && Number.isFinite(compare) && compare > price ? compare : price;
    // Only advertise a displayed offer that applies automatically at checkout.
    const offer = item.offerPrice;
    const selling = offer != null && offer === item.checkoutPrice && offer > 0 && offer < price ? offer : price;
    const regularAmount = regular.toFixed(2);
    const sellingAmount = selling.toFixed(2);
    const regularAgorot = Number(regularAmount.replace(".", ""));
    const sellingAgorot = Number(sellingAmount.replace(".", ""));
    const sale = sellingAgorot > 0 && sellingAgorot < regularAgorot ? sellingAmount + " ILS" : "";
    const primary = paths.find(p => p.category.id === product.cat) ?? paths[0];
    const codes = paths.flatMap(({ category, subs }) =>
      ["", ...subs].map(sub => metaCategoryCode(category.id, sub)));
    const description = product.desc?.join(" ").trim() || `${product.name} · ${primary?.category.name ?? brand} · האחים כהן`;
    rows.push([
      id, product.name.slice(0, 200), description.slice(0, 5000), selected ? "in stock" : "out of stock", "new",
      regularAmount + " ILS", sale, storefrontUrl(storefrontProductPath(product.id)), image,
      brand || "האחים כהן", [primary?.category.name, primary?.subs[0]].filter(Boolean).join(" > "),
      label(paths.map(p => p.category.name)), label(paths.flatMap(p => p.subs)), codes.slice(0, 9).join(" "),
      brand ? metaBrandCode(brand) : "", sale ? discountLabel(regularAgorot, sellingAgorot) : "",
    ].map(field).join(","));
    seen.add(id);
  }
  if (rows.length === 1) throw new Error("No public catalog products");
  return rows.join("\r\n") + "\r\n";
}
