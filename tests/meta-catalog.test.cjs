const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const ts = require("typescript");

function load(file, imports) {
  const { outputText } = ts.transpileModule(readFileSync(resolve(__dirname, "..", file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function("require", "exports", outputText)(name => imports[name] ?? require(name), exports);
  return exports;
}

const feed = load("lib/meta-catalog.ts", {
  "./brands": load("lib/brands.ts", {}),
  "./catalog": { productSubcategories: (p, id) => p.categorySubs[id] ?? [] },
  "./discount-percent": load("lib/discount-percent.ts", {}),
  "./storefront-seo": { storefrontProductPath: id => "/p/" + encodeURIComponent(id), storefrontUrl: path => "https://www.ahim-cohen.co.il" + path },
});
const categories = [
  { id: "winter", name: "ביגוד חורף", subs: ["מעילים וסווטשירטים", "חולצות ארוכות"] },
  { id: "pro", name: "ביגוד מקצועי", subs: ["חולצות"] },
];
const coat = {
  id: "winter coat", name: 'מעיל 3", שחור', shopifyProductId: "gid://shopify/Product/41",
  cat: "winter", cats: ["winter", "pro"], categorySubs: { winter: ["מעילים וסווטשירטים"], pro: ["חולצות"] },
  price: 90, colors: ["black"], imgs: ["https://cdn.shopify.com/default.jpg"],
  choices: [{ color: "black", price: 90, available: false }, { color: "blue", available: true, price: 99, image: "https://cdn.shopify.com/blue.jpg" }],
  desc: ["אחד\nשניים"], secret: "internal",
};

test("one public card carries all category filters and a matching available price and image", () => {
  const csv = feed.metaCatalogCsv({ products: [coat, coat, { ...coat, id: "ahim-kit-abc", shopifyProductId: "gid://shopify/Product/42" }], categories });
  const [header, row, end] = csv.split("\r\n");
  assert.equal(end, "");
  assert.match(header, /custom_label_2,custom_label_3,custom_label_4$/);
  assert.match(header, /,price,sale_price,link,/);
  assert.match(row, /^41,"מעיל 3"", שחור",אחד שניים,in stock,new,99.00 ILS,,https:\/\/www.ahim-cohen.co.il\/p\/winter%20coat,https:\/\/cdn.shopify.com\/blue.jpg,/);
  assert.ok(!csv.includes("internal") && !csv.includes("ahim-kit"));
  assert.deepEqual(row.split(",").at(-3).split(" "), [feed.metaCategoryCode("winter"), "hc132ae9c1", feed.metaCategoryCode("pro"), feed.metaCategoryCode("pro", "חולצות")]);
  assert.deepEqual(row.split(",").slice(-2), ["", ""]);
  assert.equal(csv.trim().split("\r\n").length, 2);
});

test("brand filters use canonical names, including aliases and brands outside the directory", () => {
  const code = brand => feed.metaCatalogCsv({ products: [{ ...coat, brand }], categories }).trim().split(",").at(-2);
  assert.equal(code("Carhartt"), "hba1dcfece");
  assert.equal(code("קארהארט"), code("Carhartt"));
  assert.equal(code("redback.co.il"), "hb43195196");
  assert.equal(code("  Example   Brand "), code("EXAMPLE brand"));
  assert.match(code("Example Brand"), /^hb[a-f0-9]{8}$/);
  assert.notEqual(code("Example Brand"), code("Example"));
});

test("brand-only products keep an empty category filter and exclude kits", () => {
  const boots = { ...coat, brand: "Redback", cat: "shop", cats: [], desc: [] };
  const kit = { ...boots, id: "ahim-kit-test", shopifyProductId: "gid://shopify/Product/42" };
  const csv = feed.metaCatalogCsv({ products: [boots, kit], categories });
  assert.match(csv.trim(), /,Redback,,,,,hb43195196,$/);
  assert.equal(csv.trim().split("\r\n").length, 2);
  assert.throws(() => feed.metaCatalogCsv({ products: [{ ...boots, brand: undefined }], categories }), /No public/);
});

test("discount labels match the two exported prices without rounding up or leaking coupons", () => {
  const label = (price, offerPrice, checkoutPrice, compareAtPrice) => {
    const choice = { ...coat.choices[1], price, offerPrice, checkoutPrice, compareAtPrice };
    const product = { ...coat, brand: "Carhartt", choices: [coat.choices[0], choice] };
    const row = feed.metaCatalogCsv({ products: [product], categories }).trim();
    assert.equal(row.split(",").at(-2), "hba1dcfece");
    return row.split(",").at(-1);
  };
  assert.equal(label(199, 179.1, 179.1), "10%");
  assert.equal(label(279.9, 237.92, 237.92), "15%");
  assert.equal(label(299.9, 254.92, 254.92), "15%");
  assert.equal(label(279.9, 237.93, 237.93), "14%");
  assert.equal(label(85, 69, 69), "18%");
  assert.equal(label(2.99, 2.69, 2.69), "10%");
  assert.equal(label(1, undefined, undefined, 3), "66%");
  assert.equal(label(99, 89.1, 89.1, 120), "25%");
  assert.equal(label(99, 80), "");
  assert.equal(label(99, 98.999, 98.999), "");
  assert.equal(label(99), "");
});

test("sold-out items keep their ID and invalid or uncategorized products never generate an empty successful feed", () => {
  assert.match(feed.metaCatalogCsv({ products: [{ ...coat, choices: [] }], categories }), /out of stock,new,90.00 ILS/);
  assert.throws(() => feed.metaCatalogCsv({ products: [{ ...coat, cats: [] }], categories }), /No public/);
});

test("regular and sale prices always refer to the variant pictured", () => {
  const csv = overrides => feed.metaCatalogCsv({ categories, products: [{
    ...coat, was: 250, deal: [2, 100], choices: [
      { ...coat.choices[0], compareAtPrice: 250 },
      { ...coat.choices[1], ...overrides },
    ],
  }] });
  assert.match(csv({ compareAtPrice: 120 }), /,120.00 ILS,99.00 ILS,/);
  assert.match(csv({ compareAtPrice: 120, checkoutPrice: 89.1, offerPrice: 89.1 }), /,120.00 ILS,89.10 ILS,/);
  for (const values of [{}, { offerPrice: 80 }, { checkoutPrice: 80 }, { offerPrice: 70, checkoutPrice: 80 },
    { compareAtPrice: 90 }, { compareAtPrice: Infinity }, { offerPrice: 0, checkoutPrice: 0 },
    { offerPrice: 98.999, checkoutPrice: 98.999 }]) {
    assert.match(csv(values), /,99.00 ILS,,https:/);
  }
});

function loadRoute(loadStorefrontCatalog, priceOffers = []) {
  const commerce = load("lib/admin/commerce.ts", {
    "server-only": {}, "@/lib/shopify/load-catalog": {}, "./storage": {},
    "./models": load("lib/admin/models.ts", {}),
    "./labels": { productLabelResolver: () => () => undefined },
    "./price-offers": load("lib/admin/price-offers.ts", { "@/lib/catalog": {} }),
  });
  return load("app/feeds/meta.csv/route.ts", {
    "@/lib/meta-catalog": feed,
    "@/lib/admin/commerce": commerce,
    "@/lib/admin/storage": { readAdminStore: async () => ({ labels: [], bundles: [], offers: [], priceOffers }) },
    "@/lib/shopify/storefront-catalog": { loadStorefrontCatalog },
  });
}

test("feed applies public automatic prices and respects product-specific overrides", async () => {
  const all = { id: "site", active: true, scope: "all", automatic: true, showPrice: true, unit: "percent", amount: 10 };
  const specific = { ...all, id: "one", scope: "product", productId: coat.id, unit: "fixed", amount: 16 };
  const catalog = async () => ({ products: [coat], categories });
  const csv = async offers => (await loadRoute(catalog, offers).GET()).text();
  assert.match(await csv([all]), /,99.00 ILS,89.10 ILS,/);
  assert.match(await csv([all, specific]), /,99.00 ILS,83.00 ILS,/);
  assert.match(await csv([{ ...all, automatic: false }]), /,99.00 ILS,,https:/);
  assert.match(await csv([{ ...all, active: false }]), /,99.00 ILS,,https:/);
});

test("feed requests a fresh catalog and returns 503 on failed refresh", async () => {
  const route = loadRoute(async fresh => {
    if (!fresh) return { products: [coat], categories };
    throw Error("store unavailable");
  });
  assert.equal((await route.GET()).status, 503);
});
