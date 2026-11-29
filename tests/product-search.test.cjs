const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const ts = require("typescript");

const compiled = ts.transpileModule(readFileSync(resolve(__dirname, "..", "lib/product-search.ts"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const module_ = { exports: {} };
new Function("require", "module", "exports", compiled)(require, module_, module_.exports);
const { searchCatalogProducts } = module_.exports;

const categories = { shoes: { id: "shoes", name: "הנעלה", subs: [] }, pro: { id: "pro", name: "ביגוד מקצועי", subs: [] } };
const category = (id) => categories[id];
const products = [
  { id: "s12", name: "נעל עבודה BLAZE AAG בתקן S3", cat: "shoes", sub: "נעלי בטיחות", price: 379, colors: ["שחור"], sizes: [], sku: "786", brand: "Redback", std: ["S3"] },
  { id: "p12", name: "מכנסי FORCE BROXTON CARGO", cat: "pro", sub: "מכנסיים", price: 295, colors: ["Shadow"], sizes: [], sku: "104200.029", brand: "FORCE" },
  { id: "p1", name: "חולצת דרייפיט מנדפת זיעה", cat: "pro", sub: "חולצות", price: 29, colors: ["שחור", "כחול כהה"], sizes: [],
    choices: [
      { id: "v1", color: "שחור", size: "M", price: 29, available: true, sku: "135-4-BK-M", image: "black.jpg" },
      { id: "v2", color: "כחול כהה", size: "M", price: 29, available: true, sku: "135-4-NV-M", image: "navy.jpg" },
    ] },
  { id: "s1", name: "מגף צ'לסי ¾ חום S3 ESD SRC", cat: "shoes", sub: "מגפי עבודה ובטיחות", price: 299, colors: ["חום"], sizes: [], std: ["S3"] },
];
const ids = (query) => searchCatalogProducts(products, category, query).map((hit) => hit.product.id);

test("finds products by a partial or punctuation-free SKU", () => {
  assert.deepEqual(ids("1042"), ["p12"]);
  assert.deepEqual(ids("104200029"), ["p12"]);
  assert.deepEqual(ids("786"), ["s12"]);
});

test("a variant SKU opens the matching color and size", () => {
  const [hit] = searchCatalogProducts(products, category, "135-4-nv-m");
  assert.equal(hit.product.id, "p1");
  assert.equal(hit.color, "כחול כהה");
  assert.equal(hit.size, "M");
  assert.equal(hit.image, "navy.jpg");
});

test("matches words in any order and partial words", () => {
  assert.equal(ids("S3 נעל")[0], "s12");
  assert.deepEqual(ids("blaz"), ["s12"]);
  assert.deepEqual(ids("חולצ דריי"), ["p1"]);
});

test("ignores Hebrew prefixes, plural forms, quotes and final letters", () => {
  assert.deepEqual(ids("הנעליים"), ["s12"]);
  assert.deepEqual(ids("חולצה"), ["p1"]);
  assert.deepEqual(ids("צלסי"), ["s1"]);
  assert.deepEqual(ids("מכנסיים"), ["p12"]);
});

test("tolerates a single typo", () => {
  assert.deepEqual(ids("brokston"), []);
  assert.deepEqual(ids("broxtn"), ["p12"]);
  assert.deepEqual(ids("חולסת"), ["p1"]);
  assert.deepEqual(ids("כחול"), ["p1"]);
});

test("searches by brand, category and standard", () => {
  assert.deepEqual(ids("redback"), ["s12"]);
  assert.deepEqual(ids("S3").sort(), ["s1", "s12"]);
});

test("ranks name matches before matches in other fields", () => {
  assert.equal(ids("force")[0], "p12");
});

test("selects the color named in the query", () => {
  const [hit] = searchCatalogProducts(products, category, "חולצה כחול");
  assert.equal(hit.color, "כחול כהה");
  assert.equal(hit.image, "navy.jpg");
});
