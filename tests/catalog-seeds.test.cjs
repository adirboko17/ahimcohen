const assert = require("node:assert/strict");
const { test } = require("node:test");
const { resolve } = require("node:path");
const { root, preparedCatalog } = require("./helpers/typescript-require.cjs");

const { makeView, brandDirectory } = require("@/lib/catalog-view");
const { catalogSelectors, selectSeed, seedProducts } = require("@/lib/catalog-seeds");
const { homeSections, latestArrivals, budgetPicks, visibleProductBundles } = require("@/lib/home-sections");
const { productRecommendations, setCartId, setCartProducts } = require("@/lib/product-sets");
const { brandProducts } = require("@/lib/brands");
const { productsUnder100 } = require("@/lib/under-100");
const { storefrontOffers, markStorefrontPromotions } = require("@/lib/storefront-offers");
const { businessProductOptions } = require("@/lib/business-quotes");
const { searchCatalogProducts } = require("@/lib/product-search");
const { mergeCartLines } = require("@/lib/cart-selection");
const { bundleCartProductId } = require("@/lib/admin/models");

const prepared = preparedCatalog();
const skip = prepared ? false : "run `npm run catalog:prepare` first";

const inStock = (product) => product.choices?.some((choice) => choice.available);

/** The real catalog plus a managed bundle, a priced set, and quantity offers, as the admin would add them. */
function storefront() {
  const raw = prepared.products;
  const stocked = raw.filter((product) => inStock(product) && product.imgs?.[0]);
  const [a, b, c, d, e] = stocked;
  const firstChoice = (product) => product.choices.find((choice) => choice.available);
  const managed = { ...a, id: bundleCartProductId("m1"), bundleSourceId: a.id, price: Math.round(a.price * 1.8),
    choices: a.choices.map((choice) => ({ ...choice, id: "pack-" + choice.id, sourceVariantId: choice.id })) };
  const setting = { id: a.id, revision: "1", mode: "custom", extras: [b.id],
    offer: { shopifyId: "gid://shopify/Product/999", price: 150, variants: [{ id: "gid://shopify/ProductVariant/1", components: [firstChoice(a).id, firstChoice(b).id] }] } };
  const settings = {
    managedOffers: [{ id: "m1", productId: a.id, quantity: 2, total: managed.price }],
    featuredBundles: [
      { id: "f1", productId: c.id, quantity: 3, total: Math.round(c.price * 2.5) },
      { id: "f2", productId: d.id, quantity: 2, linkedProductId: e.id },
    ],
  };
  const products = markStorefrontPromotions([...raw, managed, ...setCartProducts(raw, [setting])], settings);
  const directory = brandDirectory(products);
  return {
    products, settings, setting, directory,
    view: makeView(prepared.categories, products, { directory }),
    kits: [
      { id: "k1", name: "ערכה", items: [[a.id, 1], [b.id, 2]], total: 200, bundleProductId: managed.id },
      { id: "k2", name: "ערכה חסרה", items: [[a.id, 1], ["missing-product", 1]], total: 200 },
    ],
    published: [
      { id: "m1", name: "זוג", quantity: 2, total: managed.price, productId: a.id, cartProductId: managed.id },
      { id: "missing", name: "חסר", quantity: 2, total: 10, cartProductId: "bundle-cart-missing" },
    ],
  };
}

let shop;
const store = () => (shop ??= storefront());

/** What a page sees before the complete catalog has loaded: only its own products, no fallback. */
function seedView(select) {
  const { products, view, directory } = store();
  const seed = selectSeed(view, products, select);
  return { seed, view: makeView(prepared.categories, seed, { directory, ready: false }) };
}

/** Products are compared by id; everything else (prices, links, chosen variants) by value. */
function fingerprint(value) {
  return JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && typeof item.id === "string" && Array.isArray(item.colors) && "price" in item ? "product:" + item.id : item);
}

function assertSame(select, render, label) {
  const full = render(store().view);
  const { view } = seedView(select);
  assert.equal(fingerprint(render(view)), fingerprint(full), label);
}

test("the catalog fixture has the shape the storefront relies on", { skip }, () => {
  assert.ok(prepared.products.length > 1000);
  assert.ok(prepared.categories.length > 0);
});

test("every product page renders the same from its seed", { skip }, () => {
  const { products, setting, published } = store();
  for (const base of products) {
    const own = base.id === setting.id ? setting : undefined;
    const bundles = base.id === setting.id ? published : [];
    assertSame(catalogSelectors.product(base.id, own, bundles), (view) => {
      const item = view.product(base.id);
      if (!item) return null;
      return {
        item,
        ...productRecommendations(item, view.products, own),
        packs: bundles.map((bundle) => bundle.cartProductId && view.product(bundle.cartProductId)),
        set: own?.offer && view.product(setCartId(own.offer)),
      };
    }, base.id);
  }
});

test("a product page for an unknown id has an empty seed", { skip }, () => {
  assert.deepEqual(seedView(catalogSelectors.product("no-such-product", undefined, [])).seed, []);
});

test("every category and brand page renders the same from its seed", { skip }, () => {
  const { view } = store();
  for (const category of view.categories) {
    assertSame(catalogSelectors.category(category.id), (seen) => seen.productsInCategory(category.id), category.id);
  }
  assert.ok(view.brands.length > 10);
  for (const brand of view.brands) {
    assertSame(catalogSelectors.brand(brand), (seen) => brandProducts(seen.products, brand), brand.name);
  }
});

test("the home page renders the same from its seed for any budget picks and settings", { skip }, () => {
  const { products, view, settings, kits } = store();
  const variants = [
    { settings, kits },
    { settings: undefined, kits: [] },
    { settings: { featuredBundles: settings.featuredBundles }, kits: kits.slice(0, 1) },
  ];
  for (const variant of variants) for (let seed = 0; seed < 40; seed++) {
    const budget = budgetPicks(view.products, seed * 7919);
    assertSame(catalogSelectors.home(variant.settings, variant.kits, budget), (seen) => ({
      sections: homeSections(seen, variant.settings, variant.kits),
      arrivals: latestArrivals(seen.products),
      budget: budget.map(({ productId, choiceId }) => {
        const item = seen.product(productId);
        return [item, item?.choices?.find((choice) => choice.id === choiceId)];
      }),
    }), `seed ${seed}`);
  }
  const { seed } = seedView(catalogSelectors.home(settings, kits, budgetPicks(view.products, 1)));
  assert.ok(seed.length < products.length / 4, `home seed has ${seed.length} products`);
  const sections = homeSections(view, settings, kits);
  assert.deepEqual(sections.kits.map((kit) => kit.id).filter((id) => id.startsWith("k")), ["k1"]);
  assert.ok(sections.deals.length > 0);
});

test("the product bundles page seeds the display product, cart product and all bundle items", { skip }, () => {
  const { kits, published, view } = store();
  const [linked, missing] = kits;
  const ready = { ...linked, id: "cart-ready", bundleProductId: undefined, cartProductId: published[0].cartProductId };
  const visible = visibleProductBundles(view.product, [ready, linked, missing]);
  assert.deepEqual(visible.map(kit => kit.id), [ready.id, linked.id]);
  const { view: seeded } = seedView(catalogSelectors.productBundles(visible));
  for (const id of [...ready.items.map(([id]) => id), ready.cartProductId, linked.bundleProductId]) {
    assert.ok(seeded.product(id), id);
  }
});

test("the under-100, offers and business pages render the same from their seeds", { skip }, () => {
  const { products, settings } = store();
  assertSame(catalogSelectors.under100(), (seen) => productsUnder100(seen.products), "under-100");
  for (const offerSettings of [settings, {}, { managedOffers: settings.managedOffers }]) {
    assertSame(catalogSelectors.offers(offerSettings), (seen) => storefrontOffers(seen.products, seen.product, offerSettings), "offers");
  }
  const picked = products.filter((_, index) => index % 97 === 0).map((product) => product.id);
  for (const ids of [undefined, [], picked, ["missing-product"]]) {
    assertSame(catalogSelectors.business(ids), (seen) => businessProductOptions(seen.products, ids), "business");
  }
});

test("search results are the same from the seed for many kinds of query", { skip }, () => {
  const { products, view } = store();
  const queries = ["", " ", "נעלי עבודה", "S3", "טריקו", "פליז", "כובע", "xx-nothing-matches-xx", "א", "ab", "2", "נעל 45"];
  for (const brand of view.brands.slice(0, 15)) queries.push(brand.name, brand.name.slice(0, 3));
  for (let index = 0; index < products.length; index += 37) {
    const product = products[index];
    queries.push(product.name, product.name.split(" ").slice(0, 2).join(" "));
    const sku = product.choices?.find((choice) => choice.sku)?.sku ?? product.sku;
    if (sku) queries.push(sku, sku.slice(0, 4));
    const color = product.colors[1];
    if (color) queries.push(product.name.split(" ")[0] + " " + color);
  }
  for (const query of queries) {
    assertSame(catalogSelectors.search(query), (seen) => searchCatalogProducts(seen.products, seen.category, query), query);
  }
});

test("seeds include the products their cart lines refer to, in catalog order", { skip }, () => {
  const { products, setting } = store();
  const setId = setCartId(setting.offer);
  const seed = seedProducts(products, [setId, bundleCartProductId("m1"), "missing-product"]);
  const ids = seed.map((product) => product.id);
  for (const id of [setId, setting.id, ...setting.extras, bundleCartProductId("m1")]) assert.ok(ids.includes(id), id);
  const order = new Map(products.map((product, index) => [product.id, index]));
  assert.deepEqual(ids, [...ids].sort((x, y) => order.get(x) - order.get(y)));
  assert.equal(new Set(ids).size, ids.length);
});

test("brand counts on a seeded page describe the complete catalog", { skip }, () => {
  const { view } = store();
  const { view: seeded } = seedView(catalogSelectors.category(view.categories[0].id));
  assert.deepEqual([...seeded.brandCounts], [...view.brandCounts]);
  assert.deepEqual(seeded.brands, view.brands);
  assert.equal(seeded.ready, false);
});

test("a restored cart keeps lines added before it loaded", () => {
  const saved = [
    { key: "a|red|M", pid: "a", color: "red", size: "M", qty: 2, unitPrice: 10, instanceId: "s1" },
    { key: "b||", pid: "b", color: "", size: "", qty: 1, unitPrice: 5, instanceId: "s2" },
  ];
  const added = [
    { key: "a|red|M", pid: "a", color: "red", size: "M", qty: 1, unitPrice: 9, variantId: "v", instanceId: "n1" },
    { key: "c||", pid: "c", color: "", size: "", qty: 3, unitPrice: 1, instanceId: "n2" },
  ];
  assert.deepEqual(mergeCartLines(saved, added), [
    { ...saved[0], qty: 3, unitPrice: 9, variantId: "v" },
    saved[1],
    added[1],
  ]);
  assert.deepEqual(mergeCartLines(saved, []), saved);
  assert.deepEqual(mergeCartLines([], added), added);
  assert.equal(saved[0].qty, 2, "inputs are not modified");
});

test("the catalog endpoint is cached only for its current version", async () => {
  const dataPath = require.resolve(resolve(root, "lib/storefront-catalog-data.ts"));
  require.cache[dataPath] = { id: dataPath, filename: dataPath, loaded: true,
    exports: { storefrontCatalogBody: async () => ({ body: '{"c":[]}', version: "v123" }) } };
  const { GET } = require("@/app/api/storefront-catalog/route");
  const current = await GET(new Request("https://shop.test/api/storefront-catalog?v=v123"));
  assert.equal(current.headers.get("Cache-Control"), "public, max-age=31536000, immutable");
  assert.equal(current.headers.get("X-Catalog-Version"), "v123");
  assert.equal(await current.text(), '{"c":[]}');
  for (const url of ["https://shop.test/api/storefront-catalog?v=old", "https://shop.test/api/storefront-catalog"]) {
    const response = await GET(new Request(url));
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(await response.text(), '{"c":[]}');
  }
});
