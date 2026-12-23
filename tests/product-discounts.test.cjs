const assert = require("node:assert/strict");
const { test } = require("node:test");
require("./helpers/typescript-require.cjs");
const shopify = require("@/lib/shopify/admin-bundles");
const storage = require("@/lib/admin/storage");
const catalog = require("@/lib/shopify/load-catalog");
const eligibility = require("@/lib/admin/promotion-eligibility");
const guard = require("@/lib/admin/sale-price-guard");
const promotions = require("@/lib/admin/promotions");
const { applyAdminProducts } = require("@/lib/admin/commerce");
const { offersPageSettings, storefrontOffers } = require("@/lib/storefront-offers");

const id = "gid://shopify/Product/1";
const collectionId = "gid://shopify/Collection/11";
const handle = "ahim-promotion-eligibility-" + "a".repeat(24);
const tag = "ahim-admin-promotion";
const legacyId = "gid://shopify/DiscountAutomaticNode/8";
const prices = rows => rows.map(row => [Number(row.price), row.compareAtPrice === null ? null : Number(row.compareAtPrice)]);
const newRow = (n, price) => ({
  id: "gid://shopify/ProductVariant/" + n, price, compareAtPrice: null,
  inventoryItem: { id: "inventory" + n, tracked: false }, selectedOptions: [],
});
function fixture(t, { legacy = false, unsafe = false, modern = false, failCheck = false, failSave = false } = {}) {
  const events = [];
  const rows = [newRow(1, "200.00"), newRow(2, "129.9")];
  const store = {
    priceOffers: [{ id: "gid://shopify/DiscountAutomaticNode/1", active: true, automatic: true, scope: "all", unit: "percent", amount: 10,
      label: "10%", showPrice: true, showOnOffers: true, excludeSale: false }],
    bundles: [], labels: [], offers: [], kits: [], automaticDiscountProductIds: [], noDiscountProductIds: [],
  };
  const site = { id: store.priceOffers[0].id, discount: {
    __typename: "DiscountAutomaticBasic", status: "ACTIVE", title: "השקת אתר חדש",
    tags: [tag, handle, ...(modern ? [] : ["ahim-exclude-bundles-and-sale-prices"])],
    customerGets: { value: { percentage: 0.1 }, items: unsafe ? { allItems: true } : { collections: { nodes: [{ id: collectionId, handle }] } } },
  } };
  const old = { id: legacyId, discount: {
    __typename: "DiscountAutomaticBasic", status: "ACTIVE", title: "הנחה מיוחדת · נעליים",
    tags: [tag, "ahim-promotion-7e2e7b00-3204-4b4c-9f34-f8d74cf68333"],
    customerGets: { value: { percentage: 0.15 }, items: { products: { nodes: [{ id }] } } },
  } };
  if (legacy) {
    store.automaticDiscountProductIds.push("boots");
    store.priceOffers.unshift({ ...store.priceOffers[0], id: legacyId, productId: "boots", scope: "product", amount: 15, label: "Old" });
  }
  t.mock.method(storage, "readAdminStore", async () => store);
  t.mock.method(storage, "changeAdminStore", async change => {
    const draft = structuredClone(store);
    await change(draft);
    Object.assign(store, draft);
  });
  t.mock.method(catalog, "loadShopCatalog", async () => ({ products: [{ id: "boots", shopifyProductId: id }] }));
  t.mock.method(eligibility, "findPromotionEligibility", async () => ({
    id: collectionId, title: "זכאות למבצע · כל האתר", metadata: { jsonValue: modern ? { scope: "all" } : { signature: "old" } },
  }));
  t.mock.method(eligibility, "updatePromotionTags", async (ids, key, action) => {
    assert.deepEqual(ids, [id]);
    assert.equal(key, "ahim-own-discount");
    events.push(action);
  });
  t.mock.method(guard, "withProductPriceEdit", async (product, edit) => edit());
  t.mock.method(guard, "waitForSaleExclusion", async (product, collections, ids) => {
    assert.equal(product, id);
    assert.deepEqual(collections, [collectionId]);
    if (!events.includes("publish")) assert.deepEqual(ids, rows.map(row => row.id));
    assert.ok(ids.length && ids.every(id => rows.find(row => row.id === id)?.compareAtPrice != null));
    events.push("checked");
    if (failCheck) throw new guard.SalePriceGuardError("still eligible");
  });
  t.mock.method(shopify, "adminGraphQL", async (query, vars) => {
    if (query.includes("query AdminPromotions")) return { discountNodes: { nodes: legacy ? [site, old] : [site], pageInfo: { hasNextPage: false } } };
    if (query.includes("query EditableProduct")) return { productByIdentifier: {
      id, title: "נעליים", status: "ACTIVE", description: "", options: [],
      variants: { nodes: structuredClone(rows), pageInfo: { hasNextPage: false } },
    } };
    if (query.includes("mutation ChangeProductDiscountStatus")) {
      assert.equal(vars.id, legacyId);
      const disable = query.includes("discountAutomaticDeactivate");
      events.push(disable ? "stop" : "restart");
      old.discount.status = disable ? "EXPIRED" : "ACTIVE";
      return { result: { saved: { id: legacyId, automaticDiscount: { status: old.discount.status } }, userErrors: [] } };
    }
    assert.match(query, /mutation SaveProductVariants/);
    assert.match(query, /allowPartialUpdates: false/);
    const publish = vars.variants[0].price != null;
    events.push(publish ? "publish" : vars.variants[0].compareAtPrice ? "stage" : "rollback");
    if (publish && failSave) return { productVariantsBulkUpdate: { userErrors: [{ message: "rejected" }] } };
    for (const patch of vars.variants) Object.assign(rows.find(row => row.id === patch.id), patch);
    return { productVariantsBulkUpdate: { productVariants: vars.variants, userErrors: [] } };
  });
  return { store, rows, events, old };
}

function save(amount, label = "", mode = "custom") {
  const data = new FormData();
  for (const [key, value] of Object.entries({ handle: "boots", mode, amount, label })) data.set(key, String(value));
  return promotions.saveProductDiscount(data);
}

test("all variants get a compare-at sale only after verification, with no further general discount", async t => {
  const { store, rows, events } = fixture(t);
  const before = await promotions.readProductDiscount("boots");
  assert.equal(before.siteWide.amount, "10");
  assert.equal(before.siteWide.exclusions, false);
  await save(15, "חורף");
  assert.deepEqual(events, ["tagsAdd", "stage", "checked", "publish"]);
  assert.deepEqual(prices(rows), [[170, 200], [110.42, 129.9]]);
  assert.deepEqual((await promotions.readProductDiscount("boots")).custom, { unit: "percent", amount: "15", label: "חורף" });
  const catalogRows = [
    { id: "boots", name: "Boots", price: 170, was: 200, choices: [{ id: "first", available: true, price: 170 }] },
    { id: "other", name: "Other", price: 200, choices: [{ id: "second", available: true, price: 200 }] },
  ];
  // The sale still protects against stale tag lists and a general campaign with excludeSale off.
  store.automaticDiscountProductIds = [];
  const [priced, other] = applyAdminProducts(catalogRows, store);
  assert.equal(priced.price, 170);
  assert.equal(priced.promoLabel, "חורף");
  assert.equal(priced.offerPrice, undefined);
  assert.equal(priced.checkoutPrice, undefined);
  assert.equal(priced.choices[0].checkoutPrice, undefined);
  assert.equal(other.checkoutPrice, 180);
  const settings = offersPageSettings(store);
  assert.ok(settings.ownedAutomaticProductIds.includes("boots"));
  const list = storefrontOffers([priced, other], undefined, settings).discounted;
  assert.deepEqual(list.filter(row => row.product.id === "boots").map(row => row.price), [170]);
});

test("editing percentages and labels is idempotent and restoring site pricing recovers each original", async t => {
  const { rows, events, store } = fixture(t);
  rows[1].compareAtPrice = "150.00";
  await save(15);
  assert.deepEqual(prices(rows), [[170, 200], [127.5, 150]]);
  await save(20);
  await save(20, "שינוי תווית");
  assert.equal(store.saleCampaigns.length, 1);
  assert.deepEqual(prices(rows), [[160, 200], [120, 150]]);
  assert.equal(events.filter(e => e === "publish").length, 2);
  await save("", "", "site");
  assert.deepEqual(prices(rows), [[200, null], [129.9, 150]]);
  assert.equal(events.at(-1), "tagsRemove");
  assert.equal(store.saleCampaigns.length, 0);
  assert.deepEqual(store.automaticDiscountProductIds, []);
  assert.equal((await promotions.readProductDiscount("boots")).mode, "site");
});

test("a tag-based general discount is checked too, even when the special percentage is lower", async t => {
  const { rows, events, store } = fixture(t, { modern: true });
  await save(5);
  assert.deepEqual(prices(rows), [[190, 200], [123.41, 129.9]]);
  assert.equal((await promotions.readProductDiscount("boots")).custom.label, "5% הנחה");
  rows[1].price = "99.99";
  await save("", "", "none");
  assert.deepEqual(prices(rows), [[200, null], [99.99, 129.9]]);
  assert.deepEqual(store.noDiscountProductIds, ["boots"]);
  assert.equal((await promotions.readProductDiscount("boots")).mode, "none");
  assert.ok(!events.includes("tagsRemove"));
});

test("a legacy product discount stops after exclusion and before the sale is published", async t => {
  const { rows, events, store, old } = fixture(t, { legacy: true });
  assert.equal((await promotions.readProductDiscount("boots")).custom.label, "Old");
  await save(15);
  assert.deepEqual(events, ["tagsAdd", "stage", "checked", "stop", "publish"]);
  assert.equal(old.discount.status, "EXPIRED");
  assert.equal(store.priceOffers.length, 1);
  assert.equal(store.priceOffers[0].scope, "all");
  assert.equal(Number(rows[0].price), 170);
});

test("unverified exclusion never lowers prices or deactivates the previous automatic discount", async t => {
  const { rows, events, store } = fixture(t, { failCheck: true, legacy: true });
  await assert.rejects(save(15), /still eligible/);
  assert.deepEqual(events, ["tagsAdd", "stage", "checked", "rollback"]);
  assert.deepEqual(prices(rows), [[200, null], [129.9, null]]);
  assert.equal(store.saleCampaigns, undefined);
  assert.equal(store.priceOffers.length, 2);
});

test("a rejected price update restores the previous automatic discount", async t => {
  const { old, events, rows } = fixture(t, { legacy: true, failSave: true });
  await assert.rejects(save(15), /rejected/);
  assert.deepEqual(events.slice(-4), ["stop", "publish", "rollback", "restart"]);
  assert.equal(old.discount.status, "ACTIVE");
  assert.deepEqual(prices(rows), [[200, null], [129.9, null]]);
});

test("an all-items promotion without exclusions blocks saving before any change", async t => {
  const { events } = fixture(t, { unsafe: true });
  await assert.rejects(save(15), /להחריג|מוחרג/);
  assert.deepEqual(events, []);
});

test("invalid inputs and overlapping sale campaigns do not change prices", async t => {
  const { events, store, rows } = fixture(t);
  store.saleCampaigns = [{ id: "sale:other", variants: [{ variantId: rows[0].id }] }];
  for (const amount of [0, -1, 101, "0.001", "15abc"]) await assert.rejects(save(amount), /אחוז/);
  await assert.rejects(save(20), /מבצע אחר/);
  assert.deepEqual(events, []);
});

test("a null variant connection requires confirmation that the product is outside the collection", async t => {
  let member = false;
  let validCollection = true;
  t.mock.method(shopify, "adminGraphQL", async (query, vars) => {
    assert.match(query, /inCollection\(id: \$collection\)/);
    return { collection: validCollection ? { id: vars.collection } : null, product: { inCollection: member, eligible: null } };
  });
  const check = () => guard.waitForSaleExclusion(id, [collectionId], ["variant"], false);
  await check();
  validCollection = false;
  await assert.rejects(check(), guard.SalePriceGuardError);
  validCollection = true;
  member = true;
  const now = Date.now();
  let tick = 0;
  t.mock.method(Date, "now", () => now + 30000 * tick++);
  t.mock.method(require("node:timers/promises"), "setTimeout", async () => {});
  await assert.rejects(check(), guard.SalePriceGuardError);
});
