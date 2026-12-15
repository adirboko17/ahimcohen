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
  "./brands": { canonicalBrandName: name => name },
  "./catalog": { productSubcategories: (p, id) => p.categorySubs[id] ?? [] },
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
  assert.match(header, /custom_label_2$/);
  assert.match(row, /^41,"מעיל 3"", שחור",אחד שניים,in stock,new,99.00 ILS,https:\/\/www.ahim-cohen.co.il\/p\/winter%20coat,https:\/\/cdn.shopify.com\/blue.jpg,/);
  assert.ok(!csv.includes("internal") && !csv.includes("ahim-kit"));
  assert.deepEqual(row.split(",").at(-1).split(" "), [feed.metaCategoryCode("winter"), "hc132ae9c1", feed.metaCategoryCode("pro"), feed.metaCategoryCode("pro", "חולצות")]);
  assert.equal(csv.trim().split("\r\n").length, 2);
});

test("sold-out items keep their ID and invalid or uncategorized products never generate an empty successful feed", () => {
  assert.match(feed.metaCatalogCsv({ products: [{ ...coat, choices: [] }], categories }), /out of stock,new,90.00 ILS/);
  assert.throws(() => feed.metaCatalogCsv({ products: [{ ...coat, cats: [] }], categories }), /No public/);
});

test("feed requests a fresh catalog and returns 503 on failed refresh", async () => {
  const route = load("app/feeds/meta.csv/route.ts", {
    "@/lib/meta-catalog": feed,
    "@/lib/shopify/storefront-catalog": { loadStorefrontCatalog: async fresh => {
      if (!fresh) return { products: [coat], categories };
      throw Error("store unavailable");
    } },
  });
  assert.equal((await route.GET()).status, 503);
});
