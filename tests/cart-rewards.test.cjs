const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const ts = require("typescript");

function load(file) {
  const code = ts.transpileModule(readFileSync(resolve(__dirname, "..", file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const loaded = { exports: {} };
  new Function("module", "exports", "require", code)(loaded, loaded.exports, require);
  return loaded.exports;
}

const rewards = load("lib/cart-rewards.ts");
const { cartQuote } = load("lib/cart-quote.ts");
const money = (amount) => ({ amount: String(amount), currencyCode: "ILS" });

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
