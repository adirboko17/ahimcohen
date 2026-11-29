const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

const productId = "gid://shopify/Product/1";
const otherProduct = "gid://shopify/Product/2";
const parentCollection = "gid://shopify/Collection/11";
const subCollection = "gid://shopify/Collection/12";
const variantId = "gid://shopify/ProductVariant/21";
const otherVariant = "gid://shopify/ProductVariant/22";

function load(file, dependencies) {
  const source = readFileSync(path.join(__dirname, "..", file), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exported = {};
  new Function("require", "exports", compiled)(name => dependencies[name] ?? {}, exported);
  return exported;
}

function form(values) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

function promotionFixture() {
  const mutations = [];
  const collections = new Map();
  const productTags = new Map([[productId, new Set()], [otherProduct, new Set()]]);
  let categoryProducts = [productId];
  let savedDiscount;
  const eligibilityId = "gid://shopify/Collection/99";
  const adminGraphQL = async (query, variables) => {
    const productPage = ids => ({ nodes: ids.map(id => ({ id, tags: [...productTags.get(id)] })), pageInfo: { hasNextPage: false } });
    if (query.includes("query AdminPromotions")) {
      const nodes = variables.query === "tag:ahim-admin-promotion" && savedDiscount
        ? [{ id: "gid://shopify/DiscountAutomaticNode/1", discount: savedDiscount }] : [];
      return { discountNodes: { nodes, pageInfo: { hasNextPage: false } } };
    }
    if (query.includes("query FindAdminPromotion")) return { discountNode: { id: variables.id, discount: savedDiscount } };
    if (query.includes("query PromotionEligibility")) return { collectionByIdentifier: collections.get(variables.identifier.handle) ?? null };
    if (query.includes("query PromotionCategoryProducts")) return { collection: { products: productPage(categoryProducts) } };
    if (query.includes("query TaggedPromotionProducts")) {
      return { products: productPage([...productTags.keys()].filter(id => productTags.get(id).has(variables.query.slice(4)))) };
    }
    if (query.includes("mutation SetPromotionTags")) {
      const remove = query.includes("tagsRemove");
      return Object.fromEntries(Object.entries(variables).filter(([key]) => key.startsWith("id")).map(([key, id]) => {
        if (remove) productTags.get(id).delete(variables.tags[0]);
        else productTags.get(id).add(variables.tags[0]);
        return [key.replace("id", "p"), { node: { id }, userErrors: [] }];
      }));
    }
    if (query.includes("mutation CreatePromotionEligibility")) {
      const input = variables.collection;
      const collection = { id: eligibilityId, handle: input.handle, metadata: { jsonValue: JSON.parse(input.metafields[0].value) }, input };
      collections.set(input.handle, collection);
      return { collectionCreate: { collection, userErrors: [] } };
    }
    assert.match(query, /mutation CreateAdminPromotion/);
    if (query.includes("discountAutomaticBasicCreate")) assert.ok(variables.discount.tags.length <= 5);
    mutations.push({ query, input: variables.discount });
    savedDiscount = { ...variables.discount, status: "ACTIVE" };
    return { result: { saved: { id: "gid://shopify/DiscountCodeNode/1" }, userErrors: [] } };
  };
  const eligibility = load("lib/admin/promotion-eligibility.ts", {
    "node:crypto": require("node:crypto"),
    "node:timers/promises": { setTimeout: async () => {} },
    "@/lib/shopify/admin-bundles": { adminGraphQL },
  });
  const module = load("lib/admin/promotions.ts", {
    react: { cache: fn => fn },
    "@/lib/shopify/admin-bundles": { adminGraphQL },
    "./promotion-eligibility": eligibility,
    "@/lib/shopify/load-catalog": { loadShopCatalog: async () => ({
      products: [{ id: "shirt", name: "Shirt", shopifyProductId: productId }, { id: "box", shopifyProductId: otherProduct }],
    }) },
    "./storage": { readAdminStore: async () => ({ bundles: [{ active: true, bundleProductId: "box" }] }) },
    "@/lib/suppliers/storefront-collections": { supplierStorefrontCollections: async () => [
      { id: parentCollection, paths: [{ parentId: "pro", parent: "Clothing", sub: "" }] },
      { id: subCollection, paths: [{ parentId: "pro", parent: "Clothing", sub: "Shirts" }] },
    ] },
  });
  const base = { requestId: "7e2e7b00-3204-4b4c-9f34-f8d74cf68333", title: "Autumn offer", amount: "15", unit: "percent" };
  return {
    module, mutations, base, collections, productTags, eligibilityId, eligibility,
    changeCategory: ids => { categoryProducts = ids; },
  };
}

test("native coupons target a product and native category discounts include its subcategory collections", async () => {
  const { module, mutations, base } = promotionFixture();
  await module.createPromotion(form({ ...base, method: "code", code: "shirt-15", scope: "product", productId: "shirt" }));
  assert.match(mutations[0].query, /discountCodeBasicCreate/);
  assert.equal(mutations[0].input.code, "SHIRT-15");
  assert.ok(Date.parse(mutations[0].input.startsAt) <= Date.now());
  assert.deepEqual(mutations[0].input.customerGets, { items: { products: { productsToAdd: [productId] } }, value: { percentage: 0.15 } });

  await module.createPromotion(form({ ...base, method: "automatic", scope: "category", category: '["pro",""]' }));
  assert.match(mutations[1].query, /discountAutomaticBasicCreate/);
  assert.deepEqual(mutations[1].input.customerGets.items, { collections: { add: [parentCollection, subCollection] } });
});

test("both exclusion switches use unpublished native eligibility collections for codes and automatic discounts", async () => {
  const { module, mutations, base, collections, productTags, eligibilityId } = promotionFixture();
  const started = Date.now();
  await module.createPromotion(form({ ...base, method: "automatic", scope: "all", excludeSale: "on" }));
  await module.createPromotion(form({ ...base, method: "code", code: "NEW", scope: "all", excludeBundles: "on" }));
  await module.createPromotion(form({ ...base, method: "code", code: "BOTH", scope: "all", excludeSale: "on", excludeBundles: "on" }));
  assert.match(mutations[0].query, /discountAutomaticBasicCreate/);
  assert.match(mutations[1].query, /discountCodeBasicCreate/);
  assert.match(mutations[2].query, /discountCodeBasicCreate/);
  for (const { input } of mutations) {
    assert.deepEqual(input.customerGets.items, { collections: { add: [eligibilityId] } });
    assert.equal(input.functionHandle, undefined);
    assert.ok(Date.parse(input.startsAt) >= started + 60_000);
  }
  const [sale, bundles, both] = [...collections.values()].map(collection => collection.input.sources[0].source);
  assert.equal(sale.targetType, "VARIANTS");
  assert.equal(sale.inclusion.matchType, "ALL");
  assert.deepEqual(sale.inclusion.conditions[1], { variantCompareAtPrice: { relation: "IS_NOT_SET" } });
  assert.equal(bundles.targetType, "PRODUCTS");
  assert.deepEqual(bundles.inclusion.conditions.slice(1).map(rule => rule.productTag.values[0]), ["bundle", "ahimdiscountbundle"]);
  assert.ok(bundles.inclusion.conditions.slice(1).every(rule => rule.productTag.relation === "NOT_TAGGED_WITH"));
  assert.equal(both.targetType, "VARIANTS");
  assert.equal(both.inclusion.conditions.length, 4);
  assert.ok(productTags.get(otherProduct).has("ahimdiscountbundle"));

  await assert.rejects(module.createPromotion(form({ ...base, method: "automatic", scope: "product", productId: "unknown" })),
    { constructor: module.InvalidPromotion });
  assert.equal(mutations.length, 3);
});

test("restricted category refresh removes former members, adds new members and keeps the discount code", async () => {
  const { module, mutations, base, collections, productTags, eligibility, changeCategory } = promotionFixture();
  const category = '["pro","Shirts"]';
  const scopeTag = eligibility.categoryEligibilityTag(category);
  await module.createPromotion(form({ ...base, method: "code", code: "SHIRTS", scope: "category", category, excludeSale: "on" }));
  assert.ok(productTags.get(productId).has(scopeTag));
  assert.ok(!productTags.get(otherProduct).has(scopeTag));
  const [collection] = collections.values();
  assert.deepEqual(collection.input.sources[0].source.inclusion.conditions[1], {
    productTag: { relation: "TAGGED_WITH", values: [scopeTag], matchType: "ANY" },
  });
  changeCategory([otherProduct]);
  await module.refreshPromotionCategory("gid://shopify/DiscountCodeNode/1");
  assert.ok(!productTags.get(productId).has(scopeTag));
  assert.ok(productTags.get(otherProduct).has(scopeTag));
  assert.equal(mutations.length, 1);
  assert.equal(collections.size, 1);
  assert.equal(mutations[0].input.code, "SHIRTS");
});

test("automatic category discounts with both exclusions fit Shopify's tag limit and list both exclusions", async () => {
  const { module, mutations, base, eligibilityId } = promotionFixture();
  await module.createPromotion(form({ ...base, method: "automatic", scope: "category", category: '["pro","Shirts"]',
    excludeBundles: "on", excludeSale: "on" }));
  const [{ query, input }] = mutations;
  assert.match(query, /discountAutomaticBasicCreate/);
  assert.equal(input.code, undefined);
  assert.deepEqual(input.customerGets.items, { collections: { add: [eligibilityId] } });
  const { rows: [promotion] } = await module.readPromotions();
  assert.ok(promotion.excludeBundles && promotion.excludeSale && promotion.canRefreshCategory);
});

test("product-only eligibility follows that product and reuses its collection for later promos", async () => {
  const { module, mutations, base, collections, productTags } = promotionFixture();
  await module.createPromotion(form({ ...base, method: "automatic", scope: "product", productId: "shirt", excludeSale: "on" }));
  await module.createPromotion(form({ ...base, method: "code", code: "SHIRT", scope: "product", productId: "shirt", excludeSale: "on" }));
  assert.equal(collections.size, 1);
  const [collection] = collections.values();
  const scopedTag = collection.input.sources[0].source.inclusion.conditions[1].productTag.values[0];
  assert.ok(productTags.get(productId).has(scopedTag));
  assert.ok(!productTags.get(otherProduct).has(scopedTag));
  assert.equal(mutations.length, 2);
});

test("editing prices preserves variant identities and updates only the selected SKU", async () => {
  const writes = [];
  const module = load("lib/admin/edit-product.ts", {
    "./promotions": { saleExclusionCollections: async () => [] },
    "./sale-price-guard": { withProductPriceEdit: async (_, edit) => edit() },
    "@/lib/shopify/admin-bundles": { async adminGraphQL(query, vars) {
    if (query.includes("query EditableProduct")) return { productByIdentifier: {
      id: productId, title: "Original", description: "Previous description", status: "ACTIVE", variants: { nodes: [
        { id: variantId, price: "80.00", compareAtPrice: "100.00", sku: "old" },
        { id: otherVariant, price: "90.00", compareAtPrice: null, sku: "kept" },
      ], pageInfo: { hasNextPage: false } },
    } };
    writes.push(vars);
    if (vars.variants) return { productVariantsBulkUpdate: { userErrors: [], productVariants: vars.variants } };
    return { productUpdate: { product: { id: productId }, userErrors: [] } };
  } } });
  const base = { handle: "shirt", productId, operation: "variant", variantId, originalSku: "old", originalPrices: "[100,80]",
    regular: "110", sale: "75", sku: "00123", allPrices: "on" };
  await module.saveProductEdit(form(base));
  assert.deepEqual(writes[0].variants.map(({ id, price, compareAtPrice, inventoryItem, metafields }) =>
    [id, price, compareAtPrice, inventoryItem?.sku, metafields.map(field => field.key)]), [
    [variantId, "75.00", "110.00", "00123", ["manual_price", "manual_sku"]],
    [otherVariant, "75.00", "110.00", undefined, ["manual_price"]],
  ]);
  await module.saveProductEdit(form({ ...base, allPrices: "", regular: "100", sale: "", sku: "old" }));
  assert.equal(writes[1].variants[0].compareAtPrice, null);
  await assert.rejects(module.saveProductEdit(form({ ...base, originalPrices: "[95,80]" })), { constructor: module.InvalidProductEdit });
  await assert.rejects(module.saveProductEdit(form({ ...base, sale: "110" })), { constructor: module.InvalidProductEdit });
  assert.equal(writes.length, 2);

  await module.saveProductEdit(form({ ...base, operation: "details", title: "Updated", originalTitle: "Original",
    description: "Old screen value", originalDescription: "Old screen value" }));
  assert.deepEqual(writes[2].product, { id: productId, title: "Updated",
    metafields: [{ namespace: "ahim_admin", key: "manual_title", type: "boolean", value: "true" }] });
  await module.saveProductEdit(form({ ...base, operation: "details", title: "Original", originalTitle: "Original",
    description: "<tag>\nNew line", originalDescription: "Previous description" }));
  assert.equal(writes[3].product.descriptionHtml, "<p>&lt;tag&gt;<br>New line</p>");
  assert.equal(writes[3].product.metafields[0].key, "manual_description");
});

test("a sale price is saved after the variation is excluded and the original price survives a failed check", async () => {
  for (const rejectEligibility of [false, true]) {
    const events = [];
    const row = { id: variantId, title: "Default", price: "100.00", compareAtPrice: null, sku: "" };
    const module = load("lib/admin/edit-product.ts", {
      "./promotions": { saleExclusionCollections: async () => [parentCollection] },
      "./sale-price-guard": {
        withProductPriceEdit: async (_, edit) => edit(),
        async waitForSaleExclusion(id, collections, variantIds, waitForIndex) {
          assert.equal(id, productId);
          assert.deepEqual(collections, [parentCollection]);
          assert.deepEqual(variantIds, [variantId]);
          assert.equal(waitForIndex, true);
          assert.equal(row.price, "100.00");
          assert.equal(row.compareAtPrice, "100.00");
          events.push("checked");
          if (rejectEligibility) throw new Error("Waiting for Shopify");
        },
      },
      "@/lib/shopify/admin-bundles": { async adminGraphQL(query, vars) {
        if (query.includes("query EditableProduct")) return { productByIdentifier: {
          id: productId, title: "Product", description: "", status: "ACTIVE",
          variants: { nodes: [{ ...row }], pageInfo: { hasNextPage: false } },
        } };
        assert.match(query, /mutation SaveProductVariants/);
        const [update] = vars.variants;
        events.push(update.price ? "published" : update.compareAtPrice ? "staged" : "rolled back");
        Object.assign(row, update);
        return { productVariantsBulkUpdate: { productVariants: [{ id: variantId }], userErrors: [] } };
      } },
    });
    const submission = module.saveProductEdit(form({
      handle: "shirt", productId, operation: "variant", variantId, originalSku: "", sku: "",
      originalPrices: "[100,null]", regular: "100", sale: "70",
    }));
    if (rejectEligibility) await assert.rejects(submission, /Waiting for Shopify/);
    else assert.equal(await submission, true);
    assert.deepEqual(events, ["staged", "checked", rejectEligibility ? "rolled back" : "published"]);
    assert.equal(row.price, rejectEligibility ? "100.00" : "70.00");
    assert.equal(row.compareAtPrice, rejectEligibility ? null : "100.00");
  }
});
