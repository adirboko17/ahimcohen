const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

function load(file) {
  const source = readFileSync(path.join(__dirname, "..", file), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exported = {};
  new Function("require", "exports", compiled)(name => {
    if (name === "@/lib/catalog") return { productSubcategories: (product, parent) => product.categorySubs?.[parent] ?? [] };
    return {};
  }, exported);
  return exported;
}

const { discountedAmount, productInCategory, applyPriceOffers, plannedSalePrice } = load("lib/admin/price-offers.ts");
const { shownPrice } = load("lib/pricing.ts");

const product = (overrides = {}) => ({
  id: "boots", price: 100, cat: "shoes", cats: ["shoes"], choices: [{ id: "v1", price: 100 }, { id: "v2", price: 80 }],
  ...overrides,
});

test("a percent offer lowers the shown price and keeps the charged price", () => {
  const [priced] = applyPriceOffers([product()], [{
    id: "offer", active: true, unit: "percent", amount: 10, scope: "all", productId: "", category: "",
    excludeBundles: false, excludeSale: false, showPrice: true, label: "10% באתר",
  }], new Set());
  assert.equal(priced.price, 100);
  assert.equal(priced.offerPrice, 90);
  assert.equal(priced.choices[0].price, 100);
  assert.equal(priced.choices[0].offerPrice, 90);
  assert.equal(priced.choices[1].offerPrice, 72);
  assert.equal(priced.promoLabel, "10% באתר");
  assert.deepEqual(shownPrice(priced.price, priced.was, priced.offerPrice), { price: 90, was: 100 });
});

test("sale items and bundles can be left out of a displayed offer", () => {
  const offers = [{
    id: "offer", active: true, unit: "fixed", amount: 15, scope: "all", productId: "", category: "",
    excludeBundles: true, excludeSale: true, showPrice: true, label: "קופון",
  }];
  const [sale, bundle, regular] = applyPriceOffers([
    product({ id: "sale", was: 120 }),
    product({ id: "bundle-box" }),
    product({ id: "plain", price: 40, choices: undefined }),
  ], offers, new Set(["bundle-box"]));
  assert.equal(sale.offerPrice, undefined);
  assert.equal(bundle.offerPrice, undefined);
  assert.equal(regular.offerPrice, 25);
});

test("an automatic discount is charged in the cart and a coupon stays a display price", () => {
  const offer = {
    active: true, unit: "percent", amount: 10, scope: "all", productId: "", category: "",
    excludeBundles: false, excludeSale: false, showPrice: true, label: "10%",
  };
  const [automatic] = applyPriceOffers([product()], [{ ...offer, id: "gid://shopify/DiscountAutomaticNode/1" }], new Set());
  const [coupon] = applyPriceOffers([product()], [{ ...offer, id: "gid://shopify/DiscountCodeNode/1" }], new Set());
  assert.equal(automatic.offerPrice, 90);
  assert.equal(automatic.checkoutPrice, 90);
  assert.equal(automatic.choices[1].checkoutPrice, 72);
  assert.equal(coupon.offerPrice, 90);
  assert.equal(coupon.checkoutPrice, undefined);
  assert.equal(coupon.choices[0].checkoutPrice, undefined);
});

test("a product's own automatic discount is kept when a site-wide discount would replace it", () => {
  const fleece = product({ id: "fleece", price: 100, choices: [{ id: "v", price: 100 }] });
  const site = {
    id: "gid://shopify/DiscountAutomaticNode/2", active: true, automatic: true, unit: "percent", amount: 10,
    scope: "all", productId: "", category: "", excludeBundles: false, excludeSale: false, showPrice: true, label: "10% באתר",
  };
  const own = {
    id: "gid://shopify/DiscountAutomaticNode/1", active: true, automatic: true, unit: "fixed", amount: 16,
    scope: "product", productId: "fleece", category: "", excludeBundles: false, excludeSale: false, showPrice: true, label: "16 ₪",
  };
  const [priced, other] = applyPriceOffers([fleece, product()], [site, own], new Set());
  assert.equal(priced.offerPrice, 84);
  assert.equal(priced.checkoutPrice, 84);
  assert.equal(priced.promoLabel, "16 ₪");
  assert.equal(other.offerPrice, 90);
  assert.equal(other.promoLabel, "10% באתר");

  const [hidden] = applyPriceOffers([fleece], [site], new Set(), new Set(["fleece"]));
  assert.equal(hidden.offerPrice, undefined);
  assert.equal(hidden.checkoutPrice, undefined);
});

test("stale automatic offers cannot discount converted Shopify prices a second time", () => {
  const own = {
    id: "gid://shopify/DiscountAutomaticNode/1", active: true, unit: "percent", amount: 20,
    scope: "product", productId: "boots", showPrice: true, label: "20%",
  };
  const site = { ...own, id: "site", automatic: true, scope: "all", amount: 10, label: "10%" };
  const converted = product({ price: 399.2, was: 499, choices: [
    { price: 399.2, compareAtPrice: 499 }, { price: 400, compareAtPrice: 500 },
  ] });
  const [sale] = applyPriceOffers([converted], [site, own], new Set());
  assert.equal(sale.promoLabel, "20%");
  assert.equal(sale.offerPrice, undefined);
  assert.equal(sale.checkoutPrice, undefined);
  assert.deepEqual(sale.choices, converted.choices);
  const [rounded] = applyPriceOffers([product({ price: 237.92, was: 279.9, choices: undefined })],
    [{ ...own, amount: 15 }], new Set());
  assert.equal(rounded.offerPrice, undefined);
  assert.equal(rounded.checkoutPrice, undefined);
});

test("a different automatic reduction or a display coupon still applies to an existing sale", () => {
  const sale = product({ price: 80, was: 100, choices: [{ price: 80, compareAtPrice: 100 }] });
  const own = { id: "offer", active: true, unit: "percent", amount: 10,
    scope: "product", productId: "boots", showPrice: true, automatic: true };
  const [other] = applyPriceOffers([sale], [own], new Set());
  assert.equal(other.checkoutPrice, 72);
  const [coupon] = applyPriceOffers([sale], [{ ...own, amount: 20, automatic: false }], new Set());
  assert.equal(coupon.offerPrice, 64);
});

test("a label without a shown price does not change the price", () => {
  const [priced] = applyPriceOffers([product({ promoLabel: "קיים" })], [{
    id: "sale", active: true, unit: "percent", amount: 10, scope: "category", productId: "",
    category: JSON.stringify(["shoes", ""]), excludeBundles: false, excludeSale: false, showPrice: false, label: "מבצע חורף",
  }], new Set());
  assert.equal(priced.price, 100);
  assert.equal(priced.offerPrice, undefined);
  assert.equal(priced.promoLabel, "מבצע חורף");
});

test("category matching covers a parent and one subcategory", () => {
  const parent = product({ categorySubs: { shoes: ["boots"] } });
  assert.equal(productInCategory(parent, JSON.stringify(["shoes", ""])), true);
  assert.equal(productInCategory(parent, JSON.stringify(["shoes", "boots"])), true);
  assert.equal(productInCategory(parent, JSON.stringify(["shoes", "hats"])), false);
  assert.equal(productInCategory(product({ cat: "other", cats: ["other"] }), JSON.stringify(["shoes", ""])), false);
});

test("a planned sale price discounts the selling price and keeps the higher regular price", () => {
  assert.deepEqual(plannedSalePrice("100.00", null, "percent", 10), { price: "90.00", compareAtPrice: "100.00" });
  assert.deepEqual(plannedSalePrice("90.00", "100.00", "percent", 10), { price: "81.00", compareAtPrice: "100.00" });
  assert.equal(plannedSalePrice("10.00", null, "fixed", 10), null);
  assert.equal(discountedAmount(0, "percent", 10), 0);
});

test("the shown price uses a real compare-at price when it is already higher", () => {
  assert.deepEqual(shownPrice(80, 100, 70), { price: 70, was: 100 });
  assert.deepEqual(shownPrice(80, 100, undefined), { price: 80, was: 100 });
  assert.deepEqual(shownPrice(80, 50, 90), { price: 80, was: undefined });
});
