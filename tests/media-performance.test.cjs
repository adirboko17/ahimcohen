const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { transpileModule, ModuleKind, ScriptTarget } = require("typescript");

function load(file) {
  const compiled = transpileModule(readFileSync(resolve(__dirname, "../lib/" + file + ".ts"), "utf8"), {
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
  }).outputText;
  const loaded = { exports: {} };
  new Function("exports", "module", compiled)(loaded.exports, loaded);
  return loaded.exports;
}
const { imageSources } = load("image-sources");
const { packCatalog, unpackCatalog } = load("catalog-wire");

test("responsive CDN images retain version and aspect ratio without rewriting other hosts", () => {
  const src = "https://cdn.shopify.com/s/files/1/test/files/boot.jpg?v=123&width=2000&height=2000";
  const result = imageSources(src, 640);
  assert.equal(new URL(result.src).searchParams.get("v"), "123");
  assert.equal(new URL(result.src).searchParams.get("width"), "640");
  assert.equal(new URL(result.src).searchParams.has("height"), false);
  assert.match(result.srcSet, /width=320 320w/);
  assert.doesNotMatch(result.srcSet, /960w/);
  for (const url of ["/images/category.webp", "https://example.com/a.jpg", src + "&signature=keep-me"]) {
    assert.deepEqual(imageSources(url), { src: url });
  }
  assert.deepEqual(imageSources(undefined), { src: undefined });
});

test("compact catalog round-trip preserves selections, availability, prices and optional data", () => {
  const image = "https://cdn.shopify.com/s/files/1/test/files/very-long-product-photo-name.jpg?v=123456789";
  const catalog = {
    categories: [{ id: "shoes", name: "נעלי בטיחות", subs: ["מגפיים"], image }],
    products: [{ id: "boots", name: "נעליים", cat: "shoes", sub: "מגפיים", price: 0, colors: ["שחור", ""], sizes: ["40", "41"], imgs: [image], desc: ["תיאור"], deal: [2, 99],
      choices: Array.from({ length: 80 }, (_, i) => ({ id: `gid://shopify/ProductVariant/${i}`, color: i % 2 ? "שחור" : "", size: String(40 + i), price: i + 0.5, available: i % 2 === 0, image, sku: i ? `sku-${i}` : "" })) },
      { id: "plain", name: "ללא תמונה", cat: "shoes", sub: "", price: 12, colors: [], sizes: [], choices: [
        { id: "one", color: "", size: "", price: 0, available: false },
        { id: "two", color: "", size: "", price: 12, available: true, optionsLabel: "חומר אלומיניום", sourceVariantId: "source" },
      ] },
      { id: "empty", name: "ריק", cat: "shoes", sub: "", price: 0, colors: [], sizes: [], imgs: [], choices: [] },
    ],
  };
  const original = JSON.stringify(catalog);
  const packed = packCatalog(catalog);
  const transferred = JSON.parse(JSON.stringify(packed));
  const { desc, ...boots } = catalog.products[0];
  assert.deepEqual(unpackCatalog(transferred), { ...catalog, products: [boots, ...catalog.products.slice(1)] });
  assert.equal(JSON.stringify(catalog), original, "packing must not mutate cached catalog");
  assert.equal(packed.strings.filter((s) => s === image).length, 1);
  assert.ok(Buffer.byteLength(JSON.stringify(packed)) < Buffer.byteLength(original) * 0.65);
  assert.deepEqual(unpackCatalog(packCatalog({ categories: [], products: [] })), { categories: [], products: [] });
  const offered = { id: "sale", name: "מבצע", cat: "shoes", sub: "", price: 199, offerPrice: 179.1, checkoutPrice: 179.1, colors: [], sizes: [],
    choices: [{ id: "gid://shopify/ProductVariant/7", color: "", size: "M", price: 199, available: true, offerPrice: 179.1, checkoutPrice: 179.1 }] };
  assert.deepEqual(unpackCatalog(JSON.parse(JSON.stringify(packCatalog({ categories: [], products: [offered] })))).products[0], offered);
});

test("compact catalog shortens store CDN URLs and Shopify IDs and keeps only pack description lines", () => {
  const cdn = "https://cdn.shopify.com/s/files/1/0863/4017/4130/files/";
  const catalog = { categories: [], products: [{
    id: "pack", name: "כפפות", cat: "safety", sub: "", price: 99, colors: ["שחור"], sizes: [], shopifyProductId: "gid://shopify/Product/9115571585330",
    imgs: [cdn + "a.jpg?v=1"], colorGalleries: { "שחור": [cdn + "a.jpg?v=1", cdn + "b.jpg?v=2"] }, desc: ["כפפות עבודה נוחות", "חבילה של 12 זוגות"],
    choices: [{ id: "gid://shopify/ProductVariant/48057386565938", color: "שחור", size: "", price: 99, available: true, image: cdn + "b.jpg?v=2", sourceVariantId: "gid://shopify/ProductVariant/0" }],
  }] };
  const packed = JSON.parse(JSON.stringify(packCatalog(catalog)));
  assert.equal(packed.strings.some((s) => s.includes("cdn.shopify.com")), false);
  assert.equal(JSON.stringify(packed).includes("gid://"), false);
  assert.deepEqual(unpackCatalog(packed), { ...catalog, products: [{ ...catalog.products[0], desc: ["חבילה של 12 זוגות"] }] });
});
