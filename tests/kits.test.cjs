const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const ts = require("typescript");

function load(file) {
  const code = ts.transpileModule(readFileSync(resolve(__dirname, "..", file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const result = { exports: {} };
  new Function("require", "module", "exports", code)(require, result, result.exports);
  return result.exports;
}

const kits = load("lib/kits.ts");
const variant = (n, size, available = true) => ({ id: "gid://shopify/ProductVariant/" + n, color: "שחור", size, price: 0, available });
const products = [
  { id: "fleece", name: "פליז", cat: "winter", sub: "מעילים", price: 69, colors: ["שחור"], sizes: ["M", "L"], imgs: ["fleece.jpg"],
    choices: [variant(1, "M"), variant(2, "L"), variant(3, "XL", false)] },
  { id: "hat", name: "כובע", cat: "acc", sub: "כובעים", price: 19, colors: ["שחור"], sizes: ["מידה אחת"], choices: [variant(4, "מידה אחת")] },
];
const product = id => products.find(p => p.id === id);
const items = [["fleece", 3], ["hat", 2]];
const kit = { id: "k1", name: "ערכת צוות", items, total: 199, active: true };
const offer = { shopifyId: "gid://shopify/Product/9", variantId: "gid://shopify/ProductVariant/99", price: 199, revision: kits.kitRevision(kit) };

test("a kit's regular price adds every unit at its catalog price", () => {
  assert.equal(kits.kitRegularTotal(items, product), 3 * 69 + 2 * 19);
});

test("only kits synced at their current contents and price become cart products", () => {
  const [cart] = kits.kitCartProducts(products, [{ ...kit, offer }]);
  assert.equal(cart.id, "kit-cart-k1");
  assert.equal(cart.price, 199);
  assert.equal(cart.bundleSourceId, "fleece");
  assert.deepEqual(cart.kitItems, items);
  assert.deepEqual(cart.choices, [{ id: offer.variantId, color: "", size: "", price: 199, available: true }]);
  assert.deepEqual(kits.kitCartProducts(products, [{ ...kit, total: 150, offer }]), []);
  assert.deepEqual(kits.kitCartProducts(products, [{ ...kit, active: false, offer }]), []);
  assert.deepEqual(kits.kitCartProducts(products, [kit]), []);
  assert.deepEqual(kits.kitCartProducts(products.slice(1), [{ ...kit, offer }]), []);
});

test("units must fill every product of the kit exactly with available variants", () => {
  const units = [
    { variantId: "gid://shopify/ProductVariant/2", quantity: 1 },
    { variantId: "gid://shopify/ProductVariant/1", quantity: 2 },
    { variantId: "gid://shopify/ProductVariant/4", quantity: 2 },
  ];
  const parts = kits.kitComposition(items, product, units);
  assert.deepEqual(parts.map(({ product: p, choice, quantity }) => [p.id, choice.size, quantity]),
    [["fleece", "M", 2], ["fleece", "L", 1], ["hat", "מידה אחת", 2]]);
  assert.equal(kits.kitComposition(items, product, units.slice(0, 2)), undefined);
  assert.equal(kits.kitComposition(items, product, [...units, { variantId: "gid://shopify/ProductVariant/4", quantity: 1 }]), undefined);
  assert.equal(kits.kitComposition(items, product, [{ variantId: "gid://shopify/ProductVariant/3", quantity: 3 }, units[2]]), undefined);
  assert.equal(kits.kitComposition(items, product, [{ variantId: "gid://shopify/ProductVariant/77", quantity: 3 }, units[2]]), undefined);
  assert.equal(kits.kitComposition(items, product, [{ variantId: "gid://shopify/ProductVariant/1", quantity: 1.5 }]), undefined);
});
