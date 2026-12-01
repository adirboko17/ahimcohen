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
  const toReadDiscount = input => {
    const gets = input.customerGets;
    const items = gets.items.all ? { __typename: "AllDiscountItems", allItems: true }
      : gets.items.products ? {
        __typename: "DiscountProducts",
        products: { nodes: gets.items.products.productsToAdd.map(id => ({ id })), pageInfo: { hasNextPage: false } },
      } : {
        __typename: "DiscountCollections",
        collections: {
          nodes: gets.items.collections.add.map(id => {
            const match = [...collections.values()].find(collection => collection.id === id);
            return { id, handle: match?.handle ?? "storefront-collection" };
          }),
          pageInfo: { hasNextPage: false },
        },
      };
    const value = gets.value.percentage != null
      ? { __typename: "DiscountPercentage", percentage: gets.value.percentage }
      : { __typename: "DiscountAmount", amount: { amount: gets.value.discountAmount.amount }, appliesOnEachItem: true };
    return {
      __typename: input.code ? "DiscountCodeBasic" : "DiscountAutomaticBasic",
      title: input.title, status: input.status ?? "ACTIVE", tags: input.tags,
      ...(input.code ? { codes: { nodes: [{ code: input.code }] } } : {}),
      customerGets: { value, items },
    };
  };
  const adminGraphQL = async (query, variables) => {
    const productPage = ids => ({ nodes: ids.map(id => ({ id, tags: [...productTags.get(id)] })), pageInfo: { hasNextPage: false } });
    if (query.includes("query AdminPromotions")) {
      const discount = savedDiscount && query.includes("customerGets") ? toReadDiscount(savedDiscount) : savedDiscount;
      const nodes = variables.query === "tag:ahim-admin-promotion" && discount
        ? [{ id: "gid://shopify/DiscountCodeNode/1", discount }] : [];
      return { discountNodes: { nodes, pageInfo: { hasNextPage: false } } };
    }
    if (query.includes("query FindAdminPromotion")) {
      return { discountNode: savedDiscount ? { id: variables.id, discount: toReadDiscount(savedDiscount) } : null };
    }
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
      const collection = { id: eligibilityId, handle: input.handle, title: input.title, metadata: { jsonValue: JSON.parse(input.metafields[0].value) }, input };
      collections.set(input.handle, collection);
      return { collectionCreate: { collection, userErrors: [] } };
    }
    if (query.includes("mutation UpdateAdminPromotion")) {
      mutations.push({ query, input: variables.discount, id: variables.id });
      return { result: { saved: { id: variables.id }, userErrors: [] } };
    }
    if (query.includes("mutation DeleteAdminPromotion")) {
      mutations.push({ query, id: variables.id });
      return { result: { deleted: variables.id, userErrors: [] } };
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
    "./storage": {
      readAdminStore: async () => ({ bundles: [{ active: true, bundleProductId: "box" }], priceOffers: [] }),
      changeAdminStore: async (change) => { await change({ priceOffers: [] }); },
    },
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
  assert.deepEqual(bundles.inclusion.conditions.slice(1).map(rule => rule.productTag.values[0]), ["bundle", "ahimdiscountbundle", "ahim-own-discount"]);
  assert.ok(bundles.inclusion.conditions.slice(1).every(rule => rule.productTag.relation === "NOT_TAGGED_WITH"));
  assert.equal(both.targetType, "VARIANTS");
  assert.equal(both.inclusion.conditions.length, 5);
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

test("editing a coupon keeps its type, retargets items and can delete it", async () => {
  const { module, mutations, base, eligibilityId } = promotionFixture();
  const id = "gid://shopify/DiscountCodeNode/1";
  await module.createPromotion(form({ ...base, method: "code", code: "shirt-15", scope: "product", productId: "shirt" }));
  const draft = await module.readPromotionDraft(id);
  assert.equal(draft.method, "code");
  assert.equal(draft.code, "SHIRT-15");
  assert.equal(draft.amount, "15");
  assert.equal(draft.scope, "product");
  assert.equal(draft.productId, "shirt");

  await module.updatePromotion(form({ ...base, id, title: "Renamed", method: "code", code: "SHIRT-15", scope: "product", productId: "shirt" }));
  assert.equal(mutations.at(-1).input.title, "Renamed");
  assert.equal(mutations.at(-1).input.customerGets.items, undefined);
  assert.equal(mutations.at(-1).input.startsAt, undefined);

  await module.updatePromotion(form({ ...base, id, method: "code", code: "fall-20", amount: "20", scope: "all" }));
  const updated = mutations.at(-1);
  assert.match(updated.query, /discountCodeBasicUpdate/);
  assert.equal(updated.id, id);
  assert.equal(updated.input.code, "FALL-20");
  assert.equal(updated.input.customerGets.value.percentage, 0.2);
  assert.deepEqual(updated.input.customerGets.items, {
    collections: { add: [eligibilityId] }, products: { productsToRemove: [productId] },
  });

  await module.updatePromotion(form({ ...base, id, method: "code", code: "SHIRT-15", scope: "product", productId: "shirt", excludeSale: "on" }));
  const restricted = mutations.at(-1);
  assert.deepEqual(restricted.input.customerGets.items, {
    collections: { add: [eligibilityId] }, products: { productsToRemove: [productId] },
  });
  assert.ok(Date.parse(restricted.input.startsAt) > Date.now());
  assert.ok(restricted.input.tags.includes("ahim-exclude-sale-prices"));

  await assert.rejects(module.updatePromotion(form({ ...base, id, method: "automatic", scope: "all" })),
    { constructor: module.InvalidPromotion });
  await module.deletePromotion(id);
  assert.match(mutations.at(-1).query, /discountCodeDelete/);
  assert.equal(mutations.at(-1).id, id);
});

test("a saved coupon reopens from its eligibility collection and an automatic discount can be deleted", async () => {
  const { module, mutations, base, collections } = promotionFixture();
  const id = "gid://shopify/DiscountCodeNode/1";
  await module.createPromotion(form({ ...base, method: "code", code: "SHIRT", scope: "product", productId: "shirt", excludeSale: "on" }));
  assert.equal((await module.readPromotionDraft(id)).productId, "shirt");
  const [collection] = collections.values();
  delete collection.metadata.jsonValue.scope;
  delete collection.metadata.jsonValue.productId;
  const legacy = await module.readPromotionDraft(id);
  assert.equal(legacy.scope, "product");
  assert.equal(legacy.productId, "shirt");
  assert.equal(legacy.excludeSale, true);

  await module.updatePromotion(form({ ...base, id, method: "code", code: "SHIRT", scope: "all" }));
  const cleared = mutations.at(-1);
  assert.notDeepEqual(cleared.input.customerGets.items, { all: true });
  assert.equal(cleared.input.startsAt, undefined);
  assert.equal(cleared.input.tags.includes("ahim-exclude-sale-prices"), false);
  assert.ok(cleared.input.tags.some(tag => tag.startsWith("ahim-promotion-eligibility-")));

  await module.createPromotion(form({ ...base, method: "automatic", scope: "category", category: '["pro","Shirts"]' }));
  const automatic = await module.readPromotionDraft(id);
  assert.equal(automatic.method, "automatic");
  assert.equal(automatic.code, "");
  assert.equal(automatic.scope, "category");
  assert.equal(automatic.category, '["pro","Shirts"]');
  await module.deletePromotion(id);
  assert.match(mutations.at(-1).query, /discountAutomaticDelete/);
  assert.equal(mutations.at(-1).id, "gid://shopify/DiscountAutomaticNode/1");
});

test("a site-wide discount leaves a product's own automatic discount in place", async () => {
  const { module, mutations, base, collections, productTags, eligibilityId, eligibility } = promotionFixture();
  await module.createPromotion(form({ ...base, method: "automatic", scope: "product", productId: "shirt", unit: "fixed", amount: "16" }));
  assert.ok(productTags.get(productId).has(eligibility.ownDiscountTag));

  await module.createPromotion(form({ ...base, method: "automatic", scope: "all", unit: "percent", amount: "10" }));
  const site = mutations.at(-1);
  assert.deepEqual(site.input.customerGets.items, { collections: { add: [eligibilityId] } });
  assert.equal(site.input.tags.includes("ahim-exclude-sale-prices"), false);
  const collection = [...collections.values()].at(-1);
  assert.deepEqual(collection.input.sources[0].source.inclusion.conditions.at(-1), {
    productTag: { relation: "NOT_TAGGED_WITH", values: [eligibility.ownDiscountTag], matchType: "ANY" },
  });
  assert.ok(productTags.get(productId).has(eligibility.ownDiscountTag));
  assert.ok(!productTags.get(otherProduct).has(eligibility.ownDiscountTag));
});

test("deleting a product's automatic discount lets the site-wide discount include it again", async () => {
  const { module, base, productTags, eligibility } = promotionFixture();
  await module.createPromotion(form({ ...base, method: "automatic", scope: "product", productId: "shirt", unit: "fixed", amount: "16" }));
  assert.ok(productTags.get(productId).has(eligibility.ownDiscountTag));
  await module.deletePromotion("gid://shopify/DiscountCodeNode/1");
  assert.ok(!productTags.get(productId).has(eligibility.ownDiscountTag));
});

test("editing prices preserves variant identities and updates only the selected SKU", async () => {
  const writes = [];
  const module = load("lib/admin/edit-product.ts", {
    "./promotions": { saleExclusionCollections: async () => [] },
    "./sale-price-guard": { withProductPriceEdit: async (_, edit) => edit() },
    "@/lib/shopify/admin-bundles": { async adminGraphQL(query, vars) {
    if (query.includes("query EditableProduct")) return { productByIdentifier: {
      id: productId, title: "Original", description: "Previous description", status: "ACTIVE",
      options: [{ id: "gid://shopify/ProductOption/1", name: "Title", optionValues: [{ id: "gid://shopify/ProductOptionValue/1", name: "Default Title" }] }],
      variants: { nodes: [
        { id: variantId, title: "Default", price: "80.00", compareAtPrice: "100.00", sku: "old", selectedOptions: [{ name: "Title", value: "Default Title" }], inventoryPolicy: "DENY", sellableOnlineQuantity: 0, inventoryItem: { id: "gid://shopify/InventoryItem/1", tracked: false } },
        { id: otherVariant, title: "Default", price: "90.00", compareAtPrice: null, sku: "kept", selectedOptions: [{ name: "Title", value: "Default Title" }], inventoryPolicy: "DENY", sellableOnlineQuantity: 0, inventoryItem: { id: "gid://shopify/InventoryItem/2", tracked: false } },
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
    const row = { id: variantId, title: "Default", price: "100.00", compareAtPrice: null, sku: "",
      selectedOptions: [{ name: "Title", value: "Default Title" }], inventoryPolicy: "DENY", sellableOnlineQuantity: 0,
      inventoryItem: { id: "gid://shopify/InventoryItem/1", tracked: false } };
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
          options: [{ id: "gid://shopify/ProductOption/1", name: "Title", optionValues: [{ id: "gid://shopify/ProductOptionValue/1", name: "Default Title" }] }],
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
