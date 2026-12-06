const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const ts = require("typescript");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

function load(file, dependencies = {}) {
  const code = ts.transpileModule(readFileSync(resolve(__dirname, "..", file), "utf8"), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const loaded = { exports: {} };
  new Function("module", "exports", "require", code)(loaded, loaded.exports, name => dependencies[name] ?? require(name));
  return loaded.exports;
}

const rewards = load("lib/cart-rewards.ts");
const { cartQuote } = load("lib/cart-quote.ts");
const money = (amount) => ({ amount: String(amount), currencyCode: "ILS" });

test("saving and resaving two product gift tiers retires the old automatic rule without creating discounts", async () => {
  const products = ["tee", "hat"].map(id => ({ id, shopifyProductId: "product-" + id, choices: [{ available: true }] }));
  const store = { cartRewards: rewards.emptyCartRewards() };
  store.cartRewards.gifts = { active: true, tiers: [{ id: "tee", kind: "product", productId: "tee", threshold: 299, discountId: "old-gift" }] };
  const retired = [];
  const tags = [];
  const api = load("lib/admin/cart-rewards.ts", {
    "server-only": {}, "@/lib/cart-rewards": rewards,
    "./storage": { changeAdminStore: fn => fn(store) },
    "@/lib/shopify/load-catalog": { loadShopCatalog: async () => ({ products }) },
    "./promotion-eligibility": { syncTaggedProducts: async (_tag, ids) => tags.push(ids) },
    "@/lib/shopify/admin-bundles": { adminGraphQL: async (query, variables) => {
      if (query.includes("query CartRewardDiscounts") || query.includes("query PromotionCombinations")) {
        const nodes = !retired.length && query.includes("query CartRewardDiscounts")
          ? [{ id: "old-gift", discount: { __typename: "DiscountAutomaticBxgy", status: "ACTIVE", tags: ["ahim-cart-reward"] } }] : [];
        return { discountNodes: { nodes, pageInfo: { hasNextPage: false } } };
      }
      assert.ok(query.includes("discountAutomaticDeactivate"), "unexpected discount operation");
      retired.push(variables.id);
      return { result: { userErrors: [] } };
    } },
  });
  const form = new FormData();
  form.set("giftsActive", "on");
  for (const [id, minimum] of [["tee", "299"], ["hat", "499"]]) {
    form.append("giftRow", id);
    form.set("giftProduct:" + id, id);
    form.set("giftThreshold:" + id, minimum);
    form.set("giftTitle:" + id, id);
  }
  await api.saveCartRewards(form);
  await api.saveCartRewards(form);
  assert.deepEqual(retired, ["old-gift"]);
  assert.deepEqual(tags, [["product-tee", "product-hat"], ["product-tee", "product-hat"]]);
  assert.deepEqual(store.cartRewards.gifts.tiers.map(t => [t.productId, t.threshold, t.discountId]), [["tee", 299, undefined], ["hat", 499, undefined]]);
  assert.deepEqual([...rewards.eligibleGiftIds(rewards.publicCartRewards(store.cartRewards), 499)], ["tee", "hat"]);
});

const program = {
  discounts: { active: true, unit: "fixed", combineWithCoupons: false, tiers: [
    { id: "a", threshold: 299, amount: 30 }, { id: "b", threshold: 499, amount: 60 },
  ] },
  gifts: { active: true, tiers: [
    { id: "ship", threshold: 299, kind: "shipping", title: "משלוח חינם" },
    { id: "beanie", threshold: 399, kind: "product", title: "כובע גרב", productId: "beanie" },
    { id: "socks", threshold: 599, kind: "product", title: "מארז גרביים", productId: "socks" },
  ] },
};

test("inactive programs publish nothing but the storefront free-shipping promise", () => {
  const empty = rewards.publicCartRewards(rewards.emptyCartRewards(), 299);
  assert.deepEqual(empty.discounts, []);
  assert.deepEqual(empty.gifts.map(gift => [gift.id, gift.kind, gift.threshold]), [["shipping", "shipping", 299]]);
  const configured = rewards.publicCartRewards(program, 250);
  assert.equal(configured.gifts.filter(gift => gift.kind === "shipping").length, 1);
  assert.equal(configured.gifts.find(gift => gift.kind === "shipping").threshold, 299);
});

test("a draft tier awaiting Shopify activation is kept out of storefront progress", () => {
  const settings = { ...program, discounts: { ...program.discounts, draftTiers: [{ id: "c", threshold: 699, amount: 100 }] } };
  assert.deepEqual(rewards.publicCartRewards(settings).discounts.map(tier => tier.threshold), [299, 499]);
});

test("one cart progress strip shows both shipping and gifts, including shared thresholds", () => {
  const { publicCartRewards, emptyCartRewards } = rewards;
  const rewardSettings = publicCartRewards({
    ...emptyCartRewards(),
    gifts: { active: true, tiers: [{ id: "shirt", threshold: 299, kind: "product", title: "חולצת דרייפיט", productId: "shirt" }] },
  }, 299);
  let cartQuote = {};
  const cart = [{ pid: "hat" }];
  const { CartRewardsBar } = load("components/CartRewardsBar.tsx", {
    "@/lib/cart-rewards": rewards,
    "@/lib/pricing": { fmt: amount => amount + " ₪" },
    "@/lib/store": { useStore: () => ({ cart, cartRewards: rewardSettings, cartQuote }) },
    "./icons": load("components/icons.tsx"),
  });
  const render = () => renderToStaticMarkup(createElement(CartRewardsBar));
  assert.doesNotMatch(render(), /role="progressbar"/);
  cartQuote = { quote: { subtotal: 287.82, giftBasis: 287.82, total: 287.82 } };
  const shared = render();
  assert.equal((shared.match(/role="progressbar"/g) ?? []).length, 1);
  assert.match(shared, /aria-valuenow="287.82"[^>]+aria-valuetext="חסרים 11\.18 ₪ להטבות: משלוח חינם, חולצת דרייפיט מתנה"/);
  assert.equal((shared.match(/<bdi>11\.18 ₪<\/bdi>/g) ?? []).length, 1);
  assert.doesNotMatch(shared, /class="cart-rewards-stop"/);
  cartQuote = { quote: { subtotal: 305, giftBasis: 305, total: 287.82 } };
  assert.match(render(), /data-kind="gift" data-reached="true"/);
  assert.doesNotMatch(render(), /data-kind="shipping" data-reached="true"/);
  assert.match(render(), /aria-valuemax="299"/);
  assert.match(render(), /לבחירה בסל/);
  cart.push({ pid: "shirt", gift: "shirt" });
  assert.match(render(), /המתנה בסל/);
  cartQuote = { quote: { subtotal: 538.2, giftBasis: 538.2, total: 538.2 } };
  assert.match(render(), /data-kind="shipping" data-reached="true"/);
  assert.match(render(), /כל ההטבות זמינות/);
  rewardSettings.gifts.find(gift => gift.kind === "product").threshold = 399;
  cartQuote = { quote: { subtotal: 287.82, giftBasis: 287.82, total: 287.82 } };
  const separate = render();
  assert.match(separate, /aria-valuemax="299"/);
  assert.match(separate, /<bdi>11\.18 ₪<\/bdi>/);
  assert.doesNotMatch(separate, /111\.18 ₪/);
});

test("the meter advances and retreats through the published discount tiers", () => {
  const cartRewards = rewards.publicCartRewards({
    ...program,
    discounts: { ...program.discounts, tiers: [...program.discounts.tiers, { id: "c", threshold: 699, amount: 100 }] },
  });
  const store = { cart: [{ pid: "hat" }], cartRewards, cartQuote: {} };
  const { CartRewardsBar } = load("components/CartRewardsBar.tsx", {
    "@/lib/cart-rewards": rewards, "@/lib/store": { useStore: () => store },
    "@/lib/pricing": { fmt: amount => amount + " ₪" }, "./icons": load("components/icons.tsx"),
  });
  const at = (subtotal, total = subtotal) => {
    store.cartQuote = { quote: { subtotal, giftBasis: subtotal, total } };
    return renderToStaticMarkup(createElement(CartRewardsBar));
  };
  assert.match(at(298.99), /aria-valuemax="299".*?חסרים 0\.01 ₪/);
  assert.match(at(299), /aria-valuemin="299" aria-valuemax="399" aria-valuenow="299"/);
  const middle = at(431.73, 401.73);
  assert.match(middle, /class="cart-rewards-target"><strong>60 ₪ הנחה<\/strong>/);
  assert.match(middle, /חסרים 67\.27 ₪ להטבות: 60 ₪ הנחה/);
  assert.match(middle, /<h4>כבר זכאים<\/h4>.*aria-label="הטבות שכבר זמינות".*?משלוח חינם/);
  assert.match(middle, /<details class="cart-rewards-later"><summary>הטבות בהמשך<\/summary>.*?100 ₪ הנחה/);
  assert.match(at(599), /aria-valuemin="599" aria-valuemax="699".*?חסרים 100 ₪ להטבות: 100 ₪ הנחה/);
  assert.match(at(699), /כל ההטבות זמינות/);
  assert.match(at(310), /aria-valuemax="399"/);

  const previousQuote = { subtotal: 431.73, giftBasis: 431.73, total: 401.73 };
  store.cartQuote = { pending: true, previousQuote };
  const refreshing = renderToStaticMarkup(createElement(CartRewardsBar));
  assert.match(refreshing, /aria-busy="true" data-updating="true"/);
  assert.match(refreshing, /aria-valuemax="499"/);
  assert.match(refreshing, /כבר זכאים/);
  store.cartQuote = { pending: false, error: "המחיר לא זמין" };
  const failed = renderToStaticMarkup(createElement(CartRewardsBar));
  assert.match(failed, /הזכאות טרם אומתה/);
  assert.doesNotMatch(failed, /role="progressbar"|כבר זכאים/);
});

test("the bar advertises the closest reward and keeps only the best discount tier", () => {
  const published = rewards.publicCartRewards(program);
  const at = (subtotal, giftBasis = subtotal, total = subtotal) =>
    rewards.rewardSummary(rewards.rewardMilestones(published, { subtotal, giftBasis, total }));

  const start = at(250);
  assert.equal(start.next.threshold, 299);
  assert.equal(start.next.remaining, 49);
  assert.deepEqual(start.earned, []);

  const middle = at(520, 520, 460);
  assert.equal(middle.next.key, "gift:socks");
  assert.equal(middle.next.remaining, 79);
  assert.deepEqual(middle.earned.map(item => item.key), ["gift:ship", "gift:beanie", "discount:499"]);

  const all = at(700);
  assert.equal(all.next, undefined);
  assert.equal(all.earned.filter(item => item.kind === "discount").length, 1);
});

test("shipping is measured after order discounts and gifts exclude gift products", () => {
  const published = rewards.publicCartRewards(program);
  const milestones = rewards.rewardMilestones(published, { subtotal: 310, giftBasis: 390, total: 280 });
  assert.equal(milestones.find(item => item.kind === "shipping").reached, false);
  assert.equal(milestones.find(item => item.key === "discount:299").reached, true);
  assert.deepEqual([...rewards.eligibleGiftIds(published, 399)], ["beanie"]);
  assert.deepEqual([...rewards.eligibleGiftIds(published, 398.99)], []);
});

test("cart suggestions follow shipping, gifts and later tiers as the verified cart changes", () => {
  const { cartRecommendations } = load("lib/cart-recommendations.ts", {
    "./cart-rewards": rewards, "./pricing": load("lib/pricing.ts", { "./catalog": {} }),
  });
  const settings = rewards.publicCartRewards(program);
  const variant = (price, size = "M", extra = {}) => ({ id: size, size, color: "", price, available: true, ...extra });
  const product = (id, ...choices) => ({ id, price: choices[0].price, choices });
  const catalog = [
    product("in-cart", variant(79)), product("beanie", variant(79)), product("socks", variant(79)),
    product("cheap", variant(49)), product("sold-out", variant(80, "M", { available: false })),
    product("variants", variant(120, "S", { checkoutPrice: 78.99 }), variant(79, "M"), variant(99, "L")),
    product("larger", variant(89)), product("more", variant(100)), product("last", variant(125)),
  ];
  const get = (subtotal, total = subtotal, giftBasis = subtotal) =>
    cartRecommendations(catalog, [{ pid: "in-cart" }], settings, { subtotal, total, giftBasis });
  // Spending only the 49 ₪ gap would also unlock a 30 ₪ order discount.
  const below = get(250);
  assert.equal(below.next.kind, "shipping");
  assert.equal(below.next.remaining, 49);
  assert.deepEqual(below.suggestions.map(row => row.product.id), ["variants", "larger", "more"]);
  assert.deepEqual(below.suggestions[0].options.map(option => option.variant.size), ["M", "L"]);
  assert.equal(get(328.99, 298.99).next.remaining, 0.01);
  const afterShipping = get(329, 299, 300);
  assert.equal(afterShipping.next.giftId, "beanie");
  assert.equal(afterShipping.next.remaining, 99);
  assert.deepEqual(afterShipping.suggestions[0].options.map(option => option.variant.size), ["L"]);
  assert.equal(get(429, 399, 399).next.key, "discount:499");
  assert.deepEqual(get(700), { next: undefined, suggestions: [] });
  assert.deepEqual(cartRecommendations([], [], settings, { subtotal: 80, total: 80, giftBasis: 80 }).suggestions, []);
});

test("quotes keep a free gift apart from a paid unit of the same variant and apply order discounts", () => {
  const cart = {
    lines: [
      { merchandiseId: "beanie-red", quantity: 1, subtotal: money(49), total: money(49), giftProduct: true },
      { merchandiseId: "shirt", quantity: 4, subtotal: money(400), total: money(400) },
      { merchandiseId: "beanie-red", quantity: 1, subtotal: money(49), total: money(0), gift: "beanie", giftProduct: true },
    ],
    orderDiscounts: [money(30)],
  };
  const quote = cartQuote(cart, [
    { merchandiseId: "beanie-red", quantity: 1 },
    { merchandiseId: "shirt", quantity: 4 },
    { merchandiseId: "beanie-red", quantity: 1, configurationKey: "gift:beanie" },
  ]);
  assert.equal(quote.lines["beanie-red"].total, 49);
  assert.equal(quote.lines["gift:beanie"].total, 0);
  assert.equal(quote.subtotal, 449);
  assert.equal(quote.giftBasis, 400);
  assert.equal(quote.orderDiscount, 30);
  assert.equal(quote.total, 419);
  assert.equal(quote.savings, 79);
});
