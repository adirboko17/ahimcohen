const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { test } = require("node:test");
const { transpileModule, ModuleKind, ScriptTarget } = require("typescript");

function load(file, dependencies = {}) {
  const { outputText } = transpileModule(readFileSync(resolve(__dirname, "..", file), "utf8"), {
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", outputText)(name => {
    assert.ok(Object.hasOwn(dependencies, name), `Unexpected dependency ${name}`);
    return dependencies[name];
  }, module, module.exports);
  return module.exports;
}

const placement = load("lib/category-placement.ts");
const { sub: outerwear } = placement.winterOuterwear;
const CATS = [{ id: "winter", name: "ביגוד חורף", subs: [outerwear, "ביגוד תרמי"] }];
const sorting = load("lib/category-sorting.ts", { "./catalog": {}, "./category-placement": placement });
const { supplierCategoryOptions, supplierProductCategoryPaths, categoryIsPicked, toggleSupplierCategory,
  supplierCategoryFields } = load("lib/suppliers/category-paths.ts", {
  "../category-placement": placement, "../category-sorting": sorting,
});

test("both publish forms send unresolved paths separately from existing and previously selected collections", () => {
  const collections = [{ id: "coats", title: outerwear, manual: true, published: true,
    paths: [{ parentId: "winter", parent: "ביגוד חורף", sub: outerwear }] },
    { id: "unplaced", title: "Legacy", manual: true, published: false, paths: [] }];
  const groups = supplierCategoryOptions(CATS, collections);
  const [, backed, unbacked] = groups[0].options;
  assert.equal(categoryIsPicked(unbacked, []), false);
  const picked = toggleSupplierCategory(unbacked, toggleSupplierCategory(backed, ["unplaced"]));
  assert.deepEqual(supplierCategoryFields(groups, collections, picked), {
    collection: ["coats", "unplaced"], categoryPath: ['["winter","ביגוד תרמי"]'],
  });
  assert.deepEqual(toggleSupplierCategory(unbacked, picked), ["unplaced", "coats"]);
});

test("supplier choices use current storefront labels even when several Shopify collections have old titles", () => {
  const coats = { parentId: "winter", parent: "ביגוד חורף", sub: outerwear };
  const collections = [
    { id: "coats", title: "מעילים", manual: true, published: true, paths: [coats] },
    { id: "sweats", title: "סווטשירטים וקפוצ'ונים", manual: true, published: true, paths: [coats] },
    { id: "automatic", title: outerwear, manual: false, published: true, paths: [coats] },
  ];
  const getOptions = placements => supplierCategoryOptions(placement.storefrontCategories(CATS, placements), collections)[0].options;
  const options = getOptions([]);
  assert.deepEqual(options.map(option => option.sub), ["", outerwear, "ביגוד תרמי"]);
  assert.deepEqual(options[1].ids, ["coats", "sweats"]);
  assert.equal(options[2].preferred, undefined);
  assert.deepEqual(getOptions([{ collectionId: "new", parentId: "winter", label: "ביגוד לגשם" }]).map(option => option.sub),
    ["", outerwear, "ביגוד תרמי", "ביגוד לגשם"]);
});

test("linked supplier products display storefront moves, current names and removed placements", () => {
  const categories = placement.storefrontCategories(CATS, [
    { collectionId: "new", parentId: "trips", parentName: "ציוד טיולים", label: "ציוד לשטח" },
  ]);
  const original = { parentId: "winter", parent: "שם קודם", sub: outerwear };
  const moved = { parentId: "trips", sub: "ציוד לשטח" };
  assert.deepEqual(supplierProductCategoryPaths(categories, [original, original]), [{ ...original, parent: "ביגוד חורף" }]);
  assert.deepEqual(supplierProductCategoryPaths(categories, [original], { removed: [original], added: [moved] }),
    [{ ...moved, parent: "ציוד טיולים" }]);
  assert.deepEqual(supplierProductCategoryPaths(categories, [original], { removed: [original], added: [] }), []);
});

test("publication resolves an unbacked category only after validating all requested paths against the current taxonomy", async () => {
  const store = { categoryPlacements: [] };
  const collection = { id: "gid://shopify/Collection/1", onSite: true, ruleSet: null };
  let created = 0;
  const { resolveSupplierCategoryPaths } = load("lib/suppliers/category-approval.ts", {
    "server-only": {}, "node:crypto": require("node:crypto"), "next/cache": { revalidateTag() {} },
    "@/lib/catalog": { CATS }, "@/lib/category-placement": placement,
    "@/lib/admin/storage": { readAdminStore: async () => store, changeAdminStore: async change => change(store) },
    "@/lib/shopify/fetch-catalog": { menuPlacements: () => new Map() },
    "./publication": { sitePublication: () => "site" }, "./shopify": { supplierCollections: async () => [] }, "./sites": {},
    "@/lib/shopify/admin-bundles": { adminGraphQL: async (query, variables) => {
      if (query.includes("ApprovedCategory($handle")) return { collectionByIdentifier: null };
      assert.equal(variables.collection.title, "ביגוד תרמי");
      created++;
      return { collectionCreate: { collection, userErrors: [] } };
    } },
  });
  const current = '["winter","ביגוד תרמי"]';
  await assert.rejects(resolveSupplierCategoryPaths([current, '["winter","מעילים"]']), /מבנה הקטגוריות השתנה/);
  await assert.rejects(resolveSupplierCategoryPaths(["bad json"]), /בחירת הקטגוריה אינה תקינה/);
  assert.equal(created, 0);
  assert.deepEqual(await resolveSupplierCategoryPaths([current, current]), [collection.id]);
  assert.equal(created, 1);
  assert.deepEqual(store.categoryPlacements, [{ collectionId: collection.id, parentId: "winter", label: "ביגוד תרמי" }]);
});
