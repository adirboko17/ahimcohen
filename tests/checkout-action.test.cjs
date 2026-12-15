const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const ts = require("typescript");
const compiled = ts.transpileModule(readFileSync(resolve(__dirname, "../app/actions/shopify-checkout.ts"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
function harness(fail = false, returnedCart, discountCodes = [], resolveOffer, tiers = [], overrides = {}) {
  const calls = [];
  class ShopifyError extends Error {}
  const dependencies = {
    "@/lib/cart-quote": (() => {
      const code = ts.transpileModule(readFileSync(resolve(__dirname, "../lib/cart-quote.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
      const loaded = { exports: {} };
      new Function("module", "exports", code)(loaded, loaded.exports);
      return loaded.exports;
    })(),
    "next/headers": { headers: async () => new Map([["x-forwarded-for", "203.0.113.1, 10.0.0.1"]]) },
    "@/lib/catalog": { PM: {} },
    "@/lib/shopify/config": { ShopifyError },
    "@/lib/shopify/checkout-status": { checkoutReceipt: () => "test-checkout-receipt" },
    "@/lib/admin/commerce": { managedDiscountCodes: async () => discountCodes, activeCartCouponTiers: async () => tiers },
    "@/lib/admin/quantity-offer-cart": { quantityOfferCartResolver: async () => resolveOffer },
    "@/lib/shopify/products": { findVariantForSelection: () => { throw new Error("Unexpected SKU lookup"); } },
    "@/lib/shopify/cart": { applyCartDiscountCodes: async (cart, codes) => {
      calls.push({ applied: codes });
      const tier = tiers.find(item => item.code === codes.at(-1));
      return { ...cart, orderDiscounts: [{ amount: String(tier.amount), currencyCode: "ILS" }] };
    }, createCart: async (lines, buyerIp, codes) => {
      calls.push({ lines, buyerIp, ...(codes ? { codes } : {}) });
      if (fail) throw new ShopifyError("Shopify unavailable");
      return { checkoutUrl: "https://store.myshopify.com/cart/c/test", ...(typeof returnedCart === "function" ? returnedCart(lines) : returnedCart) };
    } },
    ...overrides,
  };
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled)((name) => dependencies[name], module, module.exports);
  return { checkout: module.exports.beginShopifyCheckout, quote: module.exports.quoteShopifyCart, calls };
}
test("checkout sends the current edited variant and quantity and uses Shopify's URL", async () => {
  const { checkout, calls } = harness();
  const line = { pid: "shirt", color: "white", size: "XXL", qty: 3, variantId: "gid://shopify/ProductVariant/123" };
  const result = await checkout([line]);
  assert.deepEqual(result, { ok: true, checkoutUrl: "https://store.myshopify.com/cart/c/test", receipt: "test-checkout-receipt" });
  assert.deepEqual(calls, [{ buyerIp: "203.0.113.1", lines: [{ merchandiseId: line.variantId, quantity: 3, attributes: [{ key: "צבע", value: "white" }, { key: "מידה", value: "XXL" }] }] }]);
});
test("checkout rejects empty carts and invalid quantities before creating a Shopify cart", async () => {
  const { checkout, calls } = harness();
  for (const lines of [[], [{ pid: "shirt", qty: 0, variantId: "gid://shopify/ProductVariant/123" }]]) {
    assert.equal((await checkout(lines)).ok, false);
  }
  assert.equal(calls.length, 0);
});

test("a product-discounted purchase earns its gift without counting the gift toward either tier", async () => {
  const hat = { pid: "hat", variantId: "gid://shopify/ProductVariant/111", qty: 3 };
  const gift = { pid: "shirt", variantId: "gid://shopify/ProductVariant/222", qty: 1, gift: "shirt" };
  const money = value => ({ amount: String(value), currencyCode: "ILS" });
  let priced = 0, invoices = 0;
  const mockCart = drafts => ({ lines: drafts.map(line => line.giftThreshold
    ? { merchandiseId: line.merchandiseId, gift: "shirt", giftProduct: true, quantity: 1, subtotal: money(29), total: money(26.10) }
    : { merchandiseId: line.merchandiseId, quantity: line.quantity, subtotal: money(159.9 * line.quantity), total: money(143.91 * line.quantity) }),
  });
  const { quote, checkout } = harness(false, mockCart, [], undefined, [{ threshold: 299, amount: 30, code: "SAL-299" }], {
    "@/lib/admin/cart-rewards": { cartGiftResolver: async () => () => ({ merchandiseId: gift.variantId, quantity: 1, configurationKey: "gift:shirt", giftThreshold: 299 }) },
    "@/lib/shopify/gift-checkout": {
      calculateGiftCheckout: async ({ codes }, value) => { priced++; assert.deepEqual(codes, ["SAL-299"]); assert.equal(value.total, 401.73); },
      createGiftCheckout: async () => { invoices++; return { id: "draft", invoiceUrl: "https://shop.test/invoice" }; },
    },
  });
  const below = await quote([{ ...hat, qty: 2 }, gift]);
  assert.deepEqual(below.quote.rejectedGifts, ["shirt"]);
  assert.equal(below.quote.total, 287.82);
  assert.equal(priced, 0);
  const qualified = await quote([hat, gift]);
  assert.equal(qualified.quote.giftBasis, 431.73);
  assert.equal(qualified.quote.lines["gift:shirt"].total, 0);
  assert.equal(invoices, 0);
  assert.equal((await checkout([hat, gift], 380)).ok, false);
  assert.equal(invoices, 0);
  assert.equal((await checkout([hat, gift], 401.73)).checkoutUrl, "https://shop.test/invoice");
  assert.equal(invoices, 1);
});
test("Shopify failure is returned as a recoverable error", async () => {
  const { checkout } = harness(true);
  const result = await checkout([{ pid: "shirt", color: "white", size: "L", qty: 1, variantId: "gid://shopify/ProductVariant/123" }]);
  assert.equal(result.ok, false);
  assert.ok(result.error);
});

test("quote and checkout attach only the highest earned coupon after Shopify product discounts", async () => {
  const variantId = "gid://shopify/ProductVariant/123";
  const tiers = [ [299,30], [499,60], [699,100] ].map(([threshold, amount]) => ({ threshold, amount, code: "SAL-" + threshold }));
  for (const [subtotal, expected] of [[298.99,0], [299,30], [498.99,30], [499,60], [698.99,60], [699,100]]) {
    const money = price => ({ amount: String(price), currencyCode: "ILS" });
    const { quote, checkout, calls } = harness(false, { lines: [{ merchandiseId: variantId, quantity: 1, subtotal: money(800), total: money(subtotal) }] }, ["PACK"], undefined, tiers);
    const lines = [{ pid: "hat", variantId, color: "", size: "", qty: 1 }];
    const total = Math.round((subtotal - expected) * 100) / 100;
    assert.equal((await quote(lines)).quote.total, total);
    assert.equal((await checkout(lines, total)).ok, true);
    const attached = calls.filter(call => call.applied).map(call => call.applied);
    const codes = ["PACK", tiers.find(t => t.amount === expected)?.code];
    assert.deepEqual(attached, expected ? [codes, codes] : []);
  }
});

test("quote and checkout use the same live discounted amount; price changes require another confirmation", async () => {
  const variantId = "gid://shopify/ProductVariant/123";
  const money = (amount) => ({ amount: String(amount), currencyCode: "ILS" });
  const { checkout, quote } = harness(false, { lines: [{ merchandiseId: variantId, quantity: 2, subtotal: money(178), total: money(140) }] });
  const lines = [{ pid: "shirt", color: "blue", size: "L", qty: 2, variantId }];
  const result = await quote(lines);
  assert.equal(result.ok, true);
  assert.equal(result.quote.total, 140);
  assert.equal(result.quote.savings, 38);
  assert.equal((await checkout(lines, 140)).ok, true);
  const changed = await checkout(lines, 120);
  assert.equal(changed.ok, false);
  assert.equal(changed.checkoutUrl, undefined);
  assert.equal((await checkout([{ ...lines[0], qty: 3 }], 140)).ok, false);
});

test("multiple local lines for one variant are merged before Shopify applies the discount", async () => {
  const variantId = "gid://shopify/ProductVariant/123";
  const { checkout, calls } = harness();
  await checkout([{ pid: "shirt", color: "blue", size: "XXL", qty: 1, variantId }, { pid: "shirt", color: "כחול", size: "2XL", qty: 1, variantId }]);
  assert.equal(calls[0].lines.length, 1);
  assert.equal(calls[0].lines[0].quantity, 2);
});

test("mixed pack compositions are separate Shopify lines even when they share a pack variant", async () => {
  const variantId = "gid://shopify/ProductVariant/123";
  const money = { amount: "120", currencyCode: "ILS" };
  const shopifyLine = { merchandiseId: variantId, quantity: 1, subtotal: money, total: money };
  const { checkout, quote, calls } = harness(false, { lines: [shopifyLine, shopifyLine] }, [], (_, id, qty, units) => ({
    merchandiseId: id, quantity: qty, configurationKey: JSON.stringify(units),
    attributes: [{ key: "הרכב מארז 1", value: units.map(({ variantId }) => variantId).join(", ") }],
  }));
  const line = { pid: "bundle-cart-offer", color: "", size: "", qty: 1, variantId };
  const lines = [
    { ...line, packUnits: [{ variantId: "blue-m", quantity: 1 }, { variantId: "white-l", quantity: 2 }] },
    { ...line, packUnits: [{ variantId: "blue-m", quantity: 2 }, { variantId: "black-xl", quantity: 1 }] },
  ];
  assert.equal((await quote(lines)).quote.total, 240);
  assert.equal((await checkout(lines, 240)).ok, true);
  assert.deepEqual(calls[1].lines.map(({ attributes }) => attributes[0].value), ["blue-m, white-l", "blue-m, black-xl"]);
});

function load(file, imports = {}) {
  const code = ts.transpileModule(readFileSync(resolve(__dirname, "../lib", file + ".ts"), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const loaded = { exports: {} };
  new Function("require", "module", "exports", code)((name) => imports[name] ?? require(name), loaded, loaded.exports);
  return loaded.exports;
}

test("kit checkout groups identical selections in kit order and reports quantities per kit to both emails", async () => {
  const kits = load("kits");
  const id = n => "gid://shopify/ProductVariant/" + n;
  const cdn = "https://cdn.shopify.com/s/files/1/0863/4017/4130/files/";
  const products = [
    { id: "hat", name: "כובע", imgs: [cdn + "hat.jpg?v=3"], choices: [{ id: id(2), color: "", size: "OS", available: true }] },
    { id: "shirt", name: "חולצה", imgs: [cdn + "main.jpg"], choices: [
      { id: id(9), color: "שחור", size: "L", sku: "SH-9", available: true, image: cdn + "black.jpg?v=1" },
      { id: id(1), color: "לבן", size: "M", available: true },
      { id: id(4), color: "לבן", size: "L", available: true, image: cdn + "white.png?v=2" },
    ] },
  ];
  const kit = { id: "team", items: [["shirt", 3], ["hat", 1]], total: 99, active: true };
  kit.offer = { variantId: id(77), revision: kits.kitRevision(kit) };
  const { quantityOfferCartResolver } = load("admin/quantity-offer-cart", {
    "server-only": {}, "@/lib/catalog": { colorLabel: String }, "@/lib/sizes": load("sizes"),
    "@/lib/quantity-offers": load("quantity-offers"), "@/lib/kits": kits, "./models": load("admin/models"),
    "./bundle-mapping": { readBundleMappings: async () => [] },
    "./storage": { readAdminStore: async () => ({ kits: [kit], bundles: [], hiddenQuantityOffers: [], offers: [] }) },
    "@/lib/shopify/load-catalog": { loadShopCatalog: async () => ({ products }) },
  });
  const resolveKit = await quantityOfferCartResolver();
  const units = [9, 2, 1, 9].map(n => ({ variantId: id(n), quantity: 1 }));
  const line = { pid: "kit-cart-team", variantId: id(77), qty: 1, packUnits: units };
  const money = { amount: "198", currencyCode: "ILS" };
  const { checkout, calls } = harness(false, { lines: [{ merchandiseId: id(77), quantity: 2, subtotal: money, total: money }] }, [], resolveKit);
  assert.equal((await checkout([line, { ...line, packUnits: [...units].reverse() }], 198)).ok, true);
  assert.equal(calls[0].lines.length, 1);
  assert.equal(calls[0].lines[0].quantity, 2);
  assert.deepEqual(calls[0].lines[0].attributes, [
    { key: "הרכב חבילה 1", value: "חולצה – 2 יח׳, צבע שחור, מידה L, מק״ט SH-9" },
    { key: "הרכב חבילה 2", value: "חולצה – 1 יח׳, צבע לבן, מידה M" },
    { key: "הרכב חבילה 3", value: "כובע – 1 יח׳, מידה אחת" },
    { key: "_kit_photo_1", value: "black.jpg?v=1" },
    { key: "_kit_photo_2", value: "white.png?v=2" },
    { key: "_kit_photo_3", value: "hat.jpg?v=3" },
  ]);
  products[1].choices[0].image = "https://example.org/black.jpg";
  products[1].imgs = [];
  const missing = resolveKit(line.pid, line.variantId, 1, units).attributes;
  assert.equal(missing.some(field => field.key === "_kit_photo_1"), false);
  assert.equal(missing.find(field => field.key === "_kit_photo_2").value, "white.png?v=2");
  products[1].name = "חולצה ".repeat(50);
  const first = resolveKit(line.pid, line.variantId, 1, units).attributes[0].value;
  assert.ok(first.length <= 200 && first.endsWith("… – 2 יח׳, צבע שחור, מידה L, מק״ט SH-9"));
});

test("a mixed bundle keeps its fixed price and sends the validated unit choices to Shopify", async () => {
  const choices = [
    { id: "gray-s", color: "אפור", size: "S", available: true },
    { id: "black-l", color: "שחור", size: "L", available: true, optionsLabel: "צבע שחור · מידה L · בד כותנה" },
  ];
  const bundle = { id: "pair", name: "Pair", items: [["shirt", 2]], active: true, total: 70, mixedUnits: true, sourceVariantIds: choices.map(({ id }) => id) };
  const store = { bundles: [bundle, { ...bundle, id: "triple", items: [["shirt", 3]], mixedUnits: false }], hiddenQuantityOffers: [], offers: [], kits: [] };
  const { bundleRevision } = load("admin/bundle-mapping", { "server-only": {}, "@/lib/shopify/config": {}, "./database": {} });
  const variantId = "gid://shopify/ProductVariant/123";
  const mapping = { source_product_id: "shirt", revision: bundleRevision(store.bundles), variants: [
    { tierId: "pair", sourceVariantId: "gray-s", variantId: "gid://shopify/ProductVariant/124", price: 70 },
    { tierId: "pair", sourceVariantId: "black-l", variantId, price: 70 },
  ] };
  const { quantityOfferCartResolver } = load("admin/quantity-offer-cart", {
    "server-only": {}, "@/lib/catalog": { colorLabel: String }, "@/lib/sizes": load("sizes"),
    "@/lib/quantity-offers": load("quantity-offers"), "@/lib/kits": load("kits"), "./models": load("admin/models"),
    "./bundle-mapping": { bundleRevision, readBundleMappings: async () => [mapping] },
    "./storage": { readAdminStore: async () => store },
    "@/lib/shopify/load-catalog": { loadShopCatalog: async () => ({ products: [{ id: "shirt", choices }] }) },
  });
  const money = { amount: "70", currencyCode: "ILS" };
  const { checkout, quote, calls } = harness(false, { lines: [{ merchandiseId: variantId, quantity: 1, subtotal: money, total: money }] }, [], await quantityOfferCartResolver());
  const line = { pid: "bundle-cart-pair", qty: 1, variantId, packUnits: choices.map(({ id }) => ({ variantId: id, quantity: 1 })) };
  assert.equal((await quote([line])).quote.total, 70);
  assert.equal((await checkout([line], 70)).ok, true);
  assert.equal(calls[1].lines[0].quantity, 1);
  assert.deepEqual(calls[1].lines[0].attributes.map(({ value }) => value), ["1 יח׳ – צבע שחור, מידה L, בד כותנה", "1 יח׳ – צבע אפור, מידה S"]);
  assert.equal((await quote([{ ...line, pid: "bundle-cart-triple" }])).ok, false);
  assert.equal((await quote([{ ...line, packUnits: line.packUnits.slice(0, 1) }])).ok, false);
  choices[0].available = false;
  assert.equal((await quote([line])).ok, false);
  assert.equal(calls.length, 2);
});

test("managed quantity discount codes are sent to both the quote and checkout", async () => {
  const variantId = "gid://shopify/ProductVariant/123";
  const money = (amount) => ({ amount: String(amount), currencyCode: "ILS" });
  const cart = { lines: [{ merchandiseId: variantId, quantity: 2, subtotal: money(178), total: money(140) }] };
  const { checkout, quote, calls } = harness(false, cart, ["BULK-CODE"]);
  const lines = [{ pid: "shirt", qty: 2, variantId }];
  assert.equal((await quote(lines)).quote.total, 140);
  assert.equal((await checkout(lines, 140)).ok, true);
  assert.deepEqual(calls.map((call) => call.codes), [["BULK-CODE"], ["BULK-CODE"]]);
});

test("managed bundle tiers use the highest qualifying package for each product", async () => {
  const compiled = ts.transpileModule(readFileSync(resolve(__dirname, "../lib/admin/commerce.ts"), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const models = { exports: {} };
  new Function("module", "exports", ts.transpileModule(readFileSync(resolve(__dirname, "../lib/admin/models.ts"), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)(models, models.exports);
  const products = [
    { id: "shirt", choices: [{ id: "shirt-m" }, { id: "shirt-l" }] },
    { id: "pants", choices: [{ id: "pants-s" }] },
  ];
  const bundles = [
    { items: [["shirt", 2]], total: 119, code: "IGNORE", active: true, bundleProductId: "shirt-pack" },
    { items: [["shirt", 2]], total: 120, code: "SHIRT2", active: true },
    { items: [["shirt", 3]], total: 160, code: "SHIRT3", active: true },
    { items: [["shirt", 4]], total: 180, code: "DRAFT", active: false },
    { items: [["shirt", 5]], total: 220, code: "", active: true },
  ];
  const offers = [{ productId: "pants", quantity: 2, code: "PANTS2", active: true }];
  let hiddenQuantityOffers = [];
  const deps = {
    "./models": models.exports,
    "./storage": { readAdminStore: async () => ({ offers, bundles, hiddenQuantityOffers }) },
    "@/lib/shopify/load-catalog": { loadShopCatalog: async () => ({ products }) },
  };
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled)((name) => deps[name] ?? {}, module, module.exports);
  const codes = (shirtLarge) => module.exports.managedDiscountCodes([
    { merchandiseId: "shirt-m", quantity: 1 },
    { merchandiseId: "shirt-l", quantity: shirtLarge },
    { merchandiseId: "pants-s", quantity: 2 },
  ]);
  assert.deepEqual(await codes(1), ["SHIRT2", "PANTS2"]);
  assert.deepEqual(await codes(2), ["SHIRT3", "PANTS2"]);
  assert.deepEqual(await codes(3), ["SHIRT3", "PANTS2"]);
  assert.deepEqual(await codes(4), ["PANTS2"]);
  hiddenQuantityOffers = ["pants"];
  assert.deepEqual(await codes(1), ["SHIRT2"]);
});

test("same product in different colors and sizes keeps separate quantities and variant IDs", async () => {
  const { checkout, calls } = harness();
  const lines = [
    { pid: "shirt", color: "white", size: "M", qty: 2, variantId: "gid://shopify/ProductVariant/101" },
    { pid: "shirt", color: "white", size: "L", qty: 1, variantId: "gid://shopify/ProductVariant/102" },
    { pid: "shirt", color: "navy", size: "M", qty: 3, variantId: "gid://shopify/ProductVariant/103" },
  ];
  assert.equal((await checkout(lines)).ok, true);
  assert.deepEqual(calls[0].lines.map((line) => [line.merchandiseId, line.quantity]), lines.map((line) => [line.variantId, line.qty]));
  for (let i = 0; i < lines.length; i++) {
    assert.deepEqual(calls[0].lines[i].attributes, [{ key: "צבע", value: lines[i].color }, { key: "מידה", value: lines[i].size }]);
  }
});

test("only repeated entries of the exact same variant are combined", async () => {
  const { checkout, calls } = harness();
  const one = { pid: "shirt", color: "white", size: "M", qty: 2, variantId: "gid://shopify/ProductVariant/101" };
  const two = { ...one, size: "L", qty: 1, variantId: "gid://shopify/ProductVariant/102" };
  assert.equal((await checkout([one, two, { ...one, qty: 3 }])).ok, true);
  assert.deepEqual(calls[0].lines.map((line) => [line.merchandiseId, line.quantity]), [[one.variantId, 5], [two.variantId, 1]]);
});
