const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

const productId = "gid://shopify/Product/5";
const colorId = "gid://shopify/ProductOption/10";
const sizeId = "gid://shopify/ProductOption/11";
const blackId = "gid://shopify/ProductOptionValue/30";
const whiteId = "gid://shopify/ProductOptionValue/31";
const smallId = "gid://shopify/ProductOptionValue/40";
const blackSmall = "gid://shopify/ProductVariant/50";
const whiteSmall = "gid://shopify/ProductVariant/51";
const locationId = "gid://shopify/Location/7";

function load(file, dependencies = {}) {
  const source = readFileSync(path.join(__dirname, "..", file), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exported = {};
  new Function("require", "exports", compiled)(name => dependencies[name] ?? require(name), exported);
  return exported;
}

const variations = load("lib/admin/product-variations.ts", {
  "@/lib/colors": load("lib/colors.ts"),
  "@/lib/sizes": load("lib/sizes.ts"),
});

function variant(id, item, options, inStock, price, compareAtPrice) {
  return {
    id, title: options.map(([, value]) => value).join(" / "), sku: id === blackSmall ? "SKU-1" : "", price, compareAtPrice,
    selectedOptions: options.map(([name, value]) => ({ name, value })),
    inventoryPolicy: inStock ? "CONTINUE" : "DENY", sellableOnlineQuantity: 0,
    inventoryItem: { id: `gid://shopify/InventoryItem/${item}`, tracked: true },
  };
}

function shirt() {
  return {
    id: productId, title: "Shirt", description: "", status: "ACTIVE",
    options: [
      { id: colorId, name: "צבע", optionValues: [{ id: blackId, name: "שחור" }, { id: whiteId, name: "לבן" }] },
      { id: sizeId, name: "מידה", optionValues: [{ id: smallId, name: "S" }] },
    ],
    variants: [
      variant(blackSmall, "1", [["צבע", "שחור"], ["מידה", "S"]], true, "80.00", "100.00"),
      variant(whiteSmall, "2", [["צבע", "לבן"], ["מידה", "S"]], false, "90.00", null),
    ],
  };
}

function operation(query) {
  return query.match(/(?:mutation|query)\s+(\w+)/)[1];
}

function shop(initial, levels = true) {
  const calls = [];
  let product = structuredClone(initial);
  let created = 0;
  const api = load("lib/admin/edit-product.ts", {
    "server-only": {},
    "./product-variations": variations,
    "./promotions": {},
    "./sale-price-guard": {},
    "@/lib/shopify/admin-bundles": { async adminGraphQL(query, vars) {
      calls.push({ name: operation(query), vars });
      if (query.includes("EditableProduct")) return { productByIdentifier: {
        id: product.id, title: product.title, description: product.description, status: product.status, options: product.options,
        variants: { nodes: product.variants, pageInfo: { hasNextPage: false, endCursor: null } },
      } };
      if (query.includes("StockLocations")) return { locations: { nodes: [{ id: locationId }] } };
      if (query.includes("VariantInventory")) return { nodes: vars.ids.map(id => ({ id, inventoryLevels: { nodes: levels ? [{ location: { id: locationId } }] : [] } })) };
      if (query.includes("SetVariantStock")) return { inventorySetQuantities: { userErrors: [] } };
      if (query.includes("ActivateOutOfStock")) return { inventoryActivate: { userErrors: [] } };
      if (query.includes("UpdateVariationOption")) {
        const option = product.options.find(item => item.id === vars.option.id);
        for (const value of vars.optionValuesToUpdate ?? []) {
          const current = option.optionValues.find(item => item.id === value.id);
          for (const row of product.variants) {
            const selected = row.selectedOptions.find(item => item.name === option.name && item.value === current.name);
            if (selected) selected.value = value.name;
          }
          current.name = value.name;
        }
        for (const value of vars.optionValuesToAdd ?? []) option.optionValues.push({ id: `gid://shopify/ProductOptionValue/9${option.optionValues.length}`, name: value.name });
        option.optionValues = option.optionValues.filter(value => !(vars.optionValuesToDelete ?? []).includes(value.id));
        return { productOptionUpdate: { userErrors: [] } };
      }
      if (query.includes("CreateVariationVariants")) {
        product.variants.push(...vars.variants.map(row => {
          created += 1;
          return variant(`gid://shopify/ProductVariant/8${created}`, `8${created}`, row.optionValues.map(value => [value.optionName, value.name]), row.inventoryPolicy === "CONTINUE", row.price, row.compareAtPrice);
        }));
        return { productVariantsBulkCreate: { userErrors: [], productVariants: vars.variants } };
      }
      if (query.includes("SaveProductVariants")) {
        for (const update of vars.variants) {
          const row = product.variants.find(item => item.id === update.id);
          if (update.inventoryPolicy) row.inventoryPolicy = update.inventoryPolicy;
          if (update.inventoryItem?.tracked !== undefined) row.inventoryItem.tracked = update.inventoryItem.tracked;
          if (update.optionValues) row.selectedOptions = update.optionValues.map(value => ({ name: value.optionName, value: value.name }));
        }
        return { productVariantsBulkUpdate: { userErrors: [], productVariants: vars.variants } };
      }
      if (query.includes("DeleteVariationVariants")) {
        product.variants = product.variants.filter(row => !vars.variantsIds.includes(row.id));
        return { productVariantsBulkDelete: { userErrors: [] } };
      }
      if (query.includes("ReplaceVariationAxes")) {
        product.options = vars.input.productOptions.map((option, index) => ({
          id: `gid://shopify/ProductOption/2${index}`, name: option.name,
          optionValues: option.values.map((value, valueIndex) => ({ id: `gid://shopify/ProductOptionValue/3${index}${valueIndex}`, name: value.name })),
        }));
        product.variants = vars.input.variants.map((row, index) => variant(row.id ?? `gid://shopify/ProductVariant/7${index}`, `7${index}`,
          row.optionValues.map(value => [value.optionName, value.name]), row.inventoryPolicy === "CONTINUE", row.price, row.compareAtPrice));
        return { productSet: { userErrors: [], product: { id: productId } } };
      }
      if (query.includes("MarkManualVariations")) return { productUpdate: { userErrors: [], product: { id: productId } } };
      if (query.includes("DeleteCatalogProduct")) return { productDelete: { userErrors: [], deletedProductId: vars.input.id } };
      assert.fail(`Unexpected ${operation(query)}`);
    } },
  });
  return { api, calls, get product() { return product; } };
}

function form(values) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

async function editable(store) {
  const product = await store.api.readEditableProduct("shirt");
  store.calls.length = 0;
  return product;
}

function payload(product, variants = product.variants, options = product.options) {
  return JSON.stringify({
    options: options.map(option => ({ name: option.name, values: option.values.map(value => ({ ...(value.id && { id: value.id }), name: value.name })) })),
    variants: variants.map(variant => ({
      ...(variant.id && { id: variant.id }),
      values: options.map(option => variant.values ? variant.values[options.indexOf(option)] : variant.selectedOptions.find(item => item.name === option.name).value),
      inStock: variant.inStock, pin: variant.pin ?? false,
    })),
  });
}

test("manual stock marks one variation out and another back in without touching its quantity", async () => {
  const store = shop(shirt());
  const product = await editable(store);
  const variants = product.variants.map(variant => ({ ...variant, pin: true, inStock: variant.id === blackSmall ? false : true }));
  assert.equal(await store.api.saveProductEdit(form({
    handle: "shirt", productId, operation: "variations", originalStructure: store.api.variationStamp(product), variations: payload(product, variants),
  })), true);
  const update = store.calls.find(call => call.name === "SaveProductVariants").vars.variants;
  assert.deepEqual(update.map(row => [row.id, row.inventoryPolicy, row.inventoryItem.tracked, row.metafields[0].key]), [
    [blackSmall, "DENY", true, "manual_stock"],
    [whiteSmall, "CONTINUE", true, "manual_stock"],
  ]);
  const quantities = store.calls.find(call => call.name === "SetVariantStock").vars.input.quantities;
  assert.deepEqual(quantities, [{ inventoryItemId: "gid://shopify/InventoryItem/1", locationId, quantity: 0, changeFromQuantity: null }]);
  assert.equal(store.calls.some(call => call.name === "MarkManualVariations"), false);
});

test("a variation without a stocked location is activated at zero", async () => {
  const store = shop(shirt(), false);
  const product = await editable(store);
  const variants = product.variants.map(variant => ({ ...variant, pin: variant.id === blackSmall, inStock: variant.id !== blackSmall }));
  await store.api.saveProductEdit(form({
    handle: "shirt", productId, operation: "variations", originalStructure: store.api.variationStamp(product), variations: payload(product, variants),
  }));
  assert.deepEqual(store.calls.filter(call => call.name === "ActivateOutOfStock").map(call => call.vars.inventoryItemId), ["gid://shopify/InventoryItem/1"]);
  assert.equal(store.calls.some(call => call.name === "SetVariantStock"), false);
});

test("adding a size keeps the existing variations and copies the closest price", async () => {
  const store = shop(shirt());
  const product = await editable(store);
  const options = product.options.map(option => option.name === "מידה"
    ? { ...option, values: [...option.values, { name: "M" }] } : option);
  const variants = [
    ...product.variants,
    { values: ["שחור", "M"], inStock: true, pin: true },
    { values: ["לבן", "M"], inStock: false, pin: true },
  ];
  await store.api.saveProductEdit(form({
    handle: "shirt", productId, operation: "variations", originalStructure: store.api.variationStamp(product), variations: payload(product, variants, options),
  }));
  const update = store.calls.find(call => call.name === "UpdateVariationOption").vars;
  assert.deepEqual(update.optionValuesToAdd, [{ name: "M" }]);
  assert.equal(update.option.id, sizeId);
  assert.deepEqual(store.calls.find(call => call.name === "CreateVariationVariants").vars.variants.map(row => [row.price, row.compareAtPrice, row.inventoryPolicy, row.optionValues.map(value => value.name)]), [
    ["80.00", "100.00", "CONTINUE", ["שחור", "M"]],
    ["90.00", null, "DENY", ["לבן", "M"]],
  ]);
  assert.equal(store.calls.some(call => call.name === "DeleteVariationVariants"), false);
  assert.equal(store.calls.some(call => call.name === "MarkManualVariations"), true);
});

test("deleting one color removes its variation and the unused color value", async () => {
  const store = shop(shirt());
  const product = await editable(store);
  const options = product.options.map(option => option.name === "צבע" ? { ...option, values: option.values.filter(value => value.name === "שחור") } : option);
  await store.api.saveProductEdit(form({
    handle: "shirt", productId, operation: "variations", originalStructure: store.api.variationStamp(product),
    variations: payload(product, product.variants.filter(variant => variant.id === blackSmall), options),
  }));
  assert.deepEqual(store.calls.find(call => call.name === "DeleteVariationVariants").vars.variantsIds, [whiteSmall]);
  assert.deepEqual(store.calls.find(call => call.name === "UpdateVariationOption").vars.optionValuesToDelete, [whiteId]);
});

test("renaming a color keeps the variation and does not translate an unchanged supplier color", async () => {
  const store = shop(shirt());
  const product = await editable(store);
  const options = product.options.map(option => option.name === "צבע" ? {
    ...option, values: option.values.map(value => value.id === blackId ? { ...value, name: "שחור פחם" } : value),
  } : option);
  const variants = [
    { ...product.variants[0], values: ["שחור פחם", "S"] },
    { ...product.variants[1], values: ["לבן", "S"] },
  ];
  await store.api.saveProductEdit(form({
    handle: "shirt", productId, operation: "variations", originalStructure: store.api.variationStamp(product), variations: payload(product, variants, options),
  }));
  assert.deepEqual(store.calls.find(call => call.name === "UpdateVariationOption").vars.optionValuesToUpdate, [{ id: blackId, name: "שחור פחם" }]);
  assert.equal(store.calls.some(call => call.name === "SaveProductVariants"), false);

  const english = shop({
    id: productId, title: "Shirt", description: "", status: "ACTIVE",
    options: [{ id: colorId, name: "Color", optionValues: [{ id: blackId, name: "Black" }] }],
    variants: [variant(blackSmall, "1", [["Color", "Black"]], true, "80.00", null)],
  });
  const saved = await editable(english);
  assert.equal(await english.api.saveProductEdit(form({
    handle: "shirt", productId, operation: "variations", originalStructure: english.api.variationStamp(saved), variations: payload(saved),
  })), false);
  assert.deepEqual(english.calls.map(call => call.name), ["EditableProduct", "EditableProduct"]);
});

test("a product without variations can gain sizes while keeping its original variation", async () => {
  const store = shop({
    id: productId, title: "Hat", description: "", status: "ACTIVE",
    options: [{ id: "gid://shopify/ProductOption/1", name: "Title", optionValues: [{ id: "gid://shopify/ProductOptionValue/1", name: "Default Title" }] }],
    variants: [variant(blackSmall, "1", [["Title", "Default Title"]], true, "50.00", null)],
  });
  const product = await editable(store);
  const options = [{ name: "מידה", values: [{ name: "S" }, { name: "M" }] }];
  const variants = [{ id: blackSmall, values: ["S"], inStock: true, pin: true }, { values: ["M"], inStock: true, pin: true }];
  await store.api.saveProductEdit(form({
    handle: "shirt", productId, operation: "variations", originalStructure: store.api.variationStamp(product), variations: payload(product, variants, options),
  }));
  const input = store.calls.find(call => call.name === "ReplaceVariationAxes").vars.input;
  assert.deepEqual(input.productOptions, [{ name: "מידה", values: [{ name: "S" }, { name: "M" }] }]);
  assert.equal(input.variants[0].id, blackSmall);
  assert.equal(input.variants[0].sku, "SKU-1");
  assert.equal(input.variants[1].id, undefined);
  assert.equal(input.variants[1].price, "50.00");
});

test("a stale variation form and product deletion are explicit", async () => {
  const store = shop(shirt());
  const product = await editable(store);
  await assert.rejects(store.api.saveProductEdit(form({
    handle: "shirt", productId, operation: "variations", originalStructure: "stale", variations: payload(product),
  })), error => error instanceof store.api.InvalidProductEdit && /מחדש/.test(error.message));
  assert.deepEqual(store.calls.map(call => call.name), ["EditableProduct"]);
  assert.equal(await store.api.saveProductEdit(form({ handle: "shirt", productId, operation: "delete" })), true);
  assert.equal(store.calls.at(-1).vars.input.id, productId);
});
