const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, "../lib/suppliers/publication.ts"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const id = "gid://shopify/Product/42";
const channel = "gid://shopify/Publication/1";

test("a stock rescan copies the exact source SKU including leading zeros and empty SKUs", () => {
  const out = {};
  new Function("require","exports",source)(key=>key === "./outline-model-sku" ? moduleFor("outline-model-sku", {}) : {},out);
  const variant = {id:"local",source:{value:"external"},sku:"old",selectedOptions:[{name:"Size",value:"M"}],
    availability:{value:"in_stock"},inventoryPolicy:"CONTINUE",inventoryItem:{tracked:true},sellableOnlineQuantity:0};
  for(const sku of ["00123",""]) {
    const [item]=out.stockPlan({variants:{nodes:[variant]}},{variants:[{id:"external",sku,options:{Size:"M"},available:true}]});
    assert.equal(item.supplierSku,sku);
    assert.equal(item.changed,false);
  }
});

test("Outline stock rescans use the product model SKU or keep the existing SKU", () => {
  const { api, product, fresh } = fixture();
  Object.assign(fresh, { domain: "www.outline.co.il", id: "1781" });
  for (const v of fresh.variants) v.sku = `vendor-${v.id}`;
  for (const v of product.variants.nodes) v.sku = "imported";

  for (const [title, sku] of [["102291 | Work pants", "102291"], ["Boots S3 · דגם F702919", "F702919"],
    ["A-SB000175 | Boot wax", "A-SB000175"], ["2 ב 1 | Hiking pants", undefined]]) {
    product.title = title;
    assert.deepEqual(api.stockPlan(product, fresh).map(item => item.supplierSku), fresh.variants.map(() => sku));
  }
  product.title = "102291 | Work pants";
  product.variants.nodes[0].sku = "manual";
  product.variants.nodes[0].manualSku = { jsonValue: true };
  const [manual, ...other] = api.stockPlan(product, fresh);
  assert.equal(manual.supplierSku, undefined);
  assert.ok(other.every(item => item.supplierSku === "102291"));

  fresh.id = "33588";
  product.title = "A5562 | Classic buckle belt";
  assert(api.stockPlan(product, fresh).every(item => item.supplierSku === undefined));
});
function moduleFor(name, deps) {
  const file = path.join(__dirname, "../lib/suppliers", name + ".ts");
  const code = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exported = {};
  new Function("require", "exports", code)(key => deps[key], exported);
  return exported;
}

function fixture() {
  const row = { source_id: "9151", shopify_product_id: id, collection_ids:["boots"], snapshot:{ id:"9151" } };
  const product = { id, source:{value:"9151"}, tags:["supplier:redback"], variants:{ nodes:[] }};
  const fresh = { variants:[] };
  for (const [i, available, own] of [[1,true,0],[2,false,0],[3,false,2]]) {
    product.variants.nodes.push({ id:"variant-"+i,source:{value:String(i)},inventoryPolicy:available?"DENY":"CONTINUE",
      availability:{value:available?"out_of_stock":"in_stock"},inventoryItem:{tracked:true},sellableOnlineQuantity:own,
      selectedOptions:[{name:"Size",value:String(i)}] });
    fresh.variants.push({id:String(i), options:{Size:String(i)}, available});
  }
  const state = { id, status:"DRAFT", onSite:false, handle:"boot", otherChannels:{nodes:[],pageInfo:{hasNextPage:false}} };
  const events = [];
  const changes = [];
  const tasks = [];
  const unpublishErrors = [];
  let pendingStock;
  const deps = {
    "server-only":{}, "node:timers/promises":{setTimeout:async()=>{}},
    "@/lib/shopify/admin-bundles":{adminGraphQL: async(query,vars)=>{
      if (query.includes("query CheckSupplierPrices")) return { nodes: product.variants.nodes.filter(v => vars.ids.includes(v.id)) };
      if (query.includes("mutation SyncSupplierPrices")) {
        assert.equal(vars.id, id);
        events.push("prices");
        return { productVariantsBulkUpdate: { userErrors: [], productVariants: vars.variants.map(update => {
          const variant = product.variants.nodes.find(v => v.id === update.id);
          variant.price = update.price;
          variant.syncedPrice = { jsonValue: JSON.parse(update.metafields[0].value) };
          return variant;
        }) } };
      }
      if (query.includes("query SupplierChannels")) return {nodes:[{...state, source:product.source, tags:product.tags}]};
      if (query.includes("mutation SupplierStock")) {
        assert.equal(vars.id,id);
        assert.match(query,/allowPartialUpdates:false/);
        events.push("stock"); changes.push(...vars.variants);
        for(const v of vars.variants) {
          assert.deepEqual(Object.keys(v).sort(),["id","inventoryPolicy","metafields"]);
          const target=product.variants.nodes.find(x=>x.id===v.id);
          target.inventoryPolicy=v.inventoryPolicy;
          target.availability.value=v.metafields[0].value;
        }
        return {productVariantsBulkUpdate:{userErrors:[]}};
      }
      if (query.includes("mutation PublishSupplierToSite")) {
        assert.equal(vars.channel,channel); events.push("channel"); state.onSite=true; return {publishablePublish:{userErrors:[]}};
      }
      if (query.includes("mutation ActivateSupplierProduct")) {
        events.push("activate"); state.status="ACTIVE"; return {productUpdate:{userErrors:[]}};
      }
      if (query.includes("mutation UnpublishSupplierFromSite")) {
        assert.deepEqual(vars, { id, channel });
        assert.match(query, /input:\[\{publicationId:\$channel\}\]/);
        events.push("unpublish");
        if (!unpublishErrors.length) state.onSite = false;
        return {publishableUnpublish:{publishable:{onSite:state.onSite},userErrors:unpublishErrors}};
      }
      assert.fail("Unexpected Admin operation");
    }},
    "@/lib/shopify/client":{storefront:async()=> {
      events.push("verify"); assert.equal(state.status,"ACTIVE"); assert.equal(state.onSite,true);
      return {nodes:product.variants.nodes.map(v=>({id:v.id,availableForSale:v.inventoryPolicy==="CONTINUE"||v.sellableOnlineQuantity>0}))};
    }},
    "./redback":{scanRedback:async()=>fresh,isPilotId:()=>true},
    "./woocommerce":{}, "./catalog-model":moduleFor("catalog-model", {}),
    "./outline-model-sku":moduleFor("outline-model-sku", {}),
    "./import-queue":{importStatuses:async(domain,ids)=>{
      assert.equal(domain,"redback.co.il"); assert.deepEqual(ids,[row.source_id]); return tasks;
    }},
    "./monitor-report":{
      pendingStockUpdate:async()=>pendingStock,
      stageStockUpdate:async(domain,sourceId,title,handle,changes)=>{
        assert.equal(domain,"redback.co.il");
        assert.equal(sourceId,row.source_id);
        assert.equal(handle,state.handle);
        assert.equal(pendingStock,undefined);
        events.push("stage");
        pendingStock = { id:"stock-update",changes };
        return pendingStock.id;
      },
      finishStockUpdate:async(domain,id,applied)=>{
        assert.equal(domain,"redback.co.il");
        assert.equal(id,pendingStock.id);
        events.push(applied ? "record" : "discard");
        pendingStock = undefined;
      },
    },
    "./shopify":{readDraft:async()=>product, repairImportedSalePrices:async (row, product)=>({product,snapshot:row.draft_snapshot}),
      repairMissingDraftBrand: async (row, product) => ({ product, snapshot: row.draft_snapshot }),
      verifyDraft:()=>events.push("contents")},
    "./storage":{withLinkedProductLock:async(_,fn)=>fn(),savePreview:async()=>events.push("save")},
  };
  deps["./price-sync"] = moduleFor("price-sync", deps);
  const api = {};
  new Function("require","exports","process",source)(key=>deps[key],api,{env:{SHOPIFY_BUNDLE_PUBLICATION_ID:channel}});
  return {api,row,state,product,fresh,events,changes,deps,tasks,unpublishErrors};
}

test("Worker Carhartt cannot be republished even if its ignored status is reset", async () => {
  const f = fixture();
  Object.assign(f.row.snapshot, { domain: "www.worker.co.il", brand: "CARHARTT" });
  f.row.review_state = "known";
  await assert.rejects(f.api.refreshLinkedProduct(f.row, true), /Outline/);
  assert.deepEqual(f.events, []);
});

test("scans follow regular price changes with the current percentage and preserve manual overrides", async () => {
  const f = fixture();
  Object.assign(f.state, { status: "ACTIVE", onSite: true });
  Object.assign(f.row, { review_state: "known", manual_price: null });
  for (const v of f.fresh.variants) Object.assign(v, { price: 60, regular: 100 });
  f.row.snapshot.variants = structuredClone(f.fresh.variants);
  f.row.draft_snapshot = { variants: f.fresh.variants.map(v => ({ ...v, price: 110, regular: 110 })) };
  for (const v of f.product.variants.nodes) Object.assign(v, { price: "110.00", compareAtPrice: null });
  const [auto, edited, sale] = f.product.variants.nodes;
  edited.price = "95";
  sale.compareAtPrice = "120";
  let percent = 10;
  Object.assign(f.deps["./storage"], {
    shopFilter: () => ({}), supplierRequest: async () => [{ percent }],
    saveCorrectedDraftPrices: async (_, token, snapshot) => { f.row.draft_snapshot = snapshot; },
  });
  const scan = () => f.api.refreshLinkedProduct(f.row, false);
  await scan();
  assert.equal(f.events.includes("prices"), false);
  for (const v of f.fresh.variants) { v.price = 70; v.regular = 123.45; }
  const saved = f.deps["./storage"].saveCorrectedDraftPrices;
  f.deps["./storage"].saveCorrectedDraftPrices = async () => { throw Error("lost database write"); };
  await assert.rejects(scan, /lost database write/);
  f.deps["./storage"].saveCorrectedDraftPrices = saved;
  await scan();
  assert.equal(auto.price, "135.80");
  assert.equal(f.row.draft_snapshot.variants[0].price, 135.8);
  assert.equal(f.events.filter(e => e === "prices").length, 1);
  assert.equal(edited.price, "95");
  assert.equal(sale.price, "110.00");
  percent = undefined;
  f.fresh.variants[0].price = 50;
  await scan();
  assert.equal(auto.price, "135.80");
  f.fresh.variants[0].regular = 90;
  await scan();
  assert.equal(auto.price, "90.00");
  f.row.manual_price = 90;
  f.fresh.variants[0].regular = 75;
  await scan();
  assert.equal(auto.price, "90.00");
});

test("publishing targets the existing product and site, synchronizes variants, and preserves local stock",async()=>{
  const f=fixture();
  assert.equal((await f.api.refreshLinkedProduct(f.row,true)).live,true);
  assert.deepEqual(f.events,["contents","stock","channel","activate","verify","save"]);
  assert.deepEqual(f.changes.map(v=>v.inventoryPolicy),["CONTINUE","DENY","DENY"]);
  f.events.length=0;
  await f.api.refreshLinkedProduct(f.row,true);
  assert.deepEqual(f.events,["verify","save"]);
  f.fresh.variants[0].available=false;
  await f.api.refreshLinkedProduct(f.row,false);
  assert.equal(f.changes.at(-1).inventoryPolicy,"DENY");
});

test("a scan alone cannot publish a draft and source failures preserve the last stock state",async()=>{
  const f=fixture();
  await f.api.refreshLinkedProduct(f.row,false);
  assert.deepEqual(f.events,["save"]);
  f.events.length=0;
  f.deps["./redback"].scanRedback=async()=>{throw Error("offline")};
  await assert.rejects(f.api.refreshLinkedProduct(f.row,true),/offline/);
  assert.deepEqual(f.events,[]);
});

test("incomplete source mappings or other selected sales channels stop publication before any write",async()=>{
  const f=fixture();
  f.fresh.variants.pop();
  await assert.rejects(f.api.refreshLinkedProduct(f.row,true));
  assert.deepEqual(f.changes,[]);
  f.state.otherChannels.nodes.push({publication:{id:"other"}});
  await assert.rejects(f.api.refreshLinkedProduct(f.row,true),/ערוצים/);
  assert.equal(f.state.onSite,false);
  assert.equal(f.state.status,"DRAFT");
});

test("a removed zero-priced size remains unavailable during publication", async () => {
  const f = fixture();
  f.fresh.variants.splice(1,1);
  const retired = f.product.variants.nodes[1];
  retired.price = "0.00";
  retired.inventoryPolicy = "DENY";
  retired.availability.value = "out_of_stock";
  assert.equal(f.api.stockPlan(f.product, f.fresh)[1].sellable, false);
  retired.sellableOnlineQuantity = 1;
  assert.throws(() => f.api.stockPlan(f.product, f.fresh), /רשימת הווריאציות/);
});

test("removing a supplier product from the site preserves its Shopify link and permits publishing it again", async () => {
  const f = fixture();
  f.state.status = "ACTIVE";
  f.state.onSite = true;
  f.state.otherChannels.nodes.push({publication:{id:"other"}});
  await f.api.unpublishLinkedProduct(f.row);
  await f.api.unpublishLinkedProduct(f.row);
  assert.deepEqual(f.events, ["unpublish"]);
  assert.equal(f.state.onSite, false);
  assert.equal(f.state.status, "ACTIVE");
  assert.equal(f.row.shopify_product_id, id);
  assert.deepEqual(f.state.otherChannels.nodes, [{publication:{id:"other"}}]);
  assert.equal((await f.api.refreshLinkedProduct(f.row, true)).live, true);
});

test("manual stock stays put and manual variations ignore added or removed supplier rows", () => {
  const f = fixture();
  const held = f.product.variants.nodes[0];
  held.manualStock = { jsonValue: true };
  held.inventoryPolicy = "DENY";
  held.sellableOnlineQuantity = 0;
  held.availability.value = "out_of_stock";
  const plan = f.api.stockPlan(f.product, f.fresh);
  assert.equal(plan[0].changed, false);
  assert.equal(plan[0].before, false);
  assert.equal(plan[0].after, false);
  assert.equal(plan[0].sellable, false);
  assert.equal(plan[1].changed, true);

  f.product.manualVariations = { jsonValue: true };
  f.product.variants.nodes.push({ id: "extra", source: null, price: "10.00", inventoryPolicy: "CONTINUE",
    inventoryItem: { tracked: true }, sellableOnlineQuantity: 0, selectedOptions: [{ name: "Size", value: "9" }],
    availability: { value: "in_stock" }, sku: "" });
  f.fresh.variants.pop();
  const manual = f.api.stockPlan(f.product, f.fresh);
  assert.deepEqual(manual.map(item => item.id), ["variant-1", "variant-2"]);
  assert.equal(manual[0].changed, false);
});

function liveVariantFixture() {
  const f = fixture();
  Object.assign(f.state, { status: "ACTIVE", onSite: true });
  Object.assign(f.row, { review_state: "known", manual_price: null, revision: "r" });
  for (const v of f.fresh.variants) Object.assign(v, { price: 100, regular: 100 });
  for (const v of f.product.variants.nodes) Object.assign(v, { price: "110.00", compareAtPrice: null, media: { nodes: [] } });
  f.row.snapshot.variants = structuredClone(f.fresh.variants);
  f.row.draft_snapshot = { variants: f.fresh.variants.map(v => ({ ...v, price: 110, regular: 110, supplierRegular: 100 })) };
  const saved = [], created = [], renamed = [];
  Object.assign(f.deps["./storage"], {
    shopFilter: () => ({}), supplierRequest: async () => [{ percent: 10 }],
    saveSyncedDraftVariants: async (_, token, snapshot) => saved.push(snapshot),
    saveCorrectedDraftPrices: async () => {},
  });
  const admin = f.deps["@/lib/shopify/admin-bundles"].adminGraphQL;
  f.deps["@/lib/shopify/admin-bundles"].adminGraphQL = async (query, vars) => {
    if (query.includes("mutation AddSupplierVariants")) {
      assert.match(query, /PRESERVE_STANDALONE_VARIANT/);
      created.push(...vars.variants);
      for (const v of vars.variants) f.product.variants.nodes.push({ id: "variant-" + v.metafields[0].value,
        source: { value: v.metafields[0].value }, availability: { value: v.metafields[1].value }, inventoryPolicy: v.inventoryPolicy,
        inventoryItem: { tracked: true }, sellableOnlineQuantity: 0, sku: v.inventoryItem.sku, price: v.price, compareAtPrice: null,
        syncedPrice: { jsonValue: JSON.parse(v.metafields[2].value) }, media: { nodes: [] },
        selectedOptions: v.optionValues.map(o => ({ name: o.optionName, value: o.name })) });
      return { productVariantsBulkCreate: { userErrors: [] } };
    }
    if (query.includes("mutation RenameSupplierVariants")) {
      renamed.push(...vars.variants);
      for (const v of vars.variants) f.product.variants.nodes.find(n => n.id === v.id).selectedOptions =
        v.optionValues.map(o => ({ name: o.optionName, value: o.name }));
      return { productVariantsBulkUpdate: { userErrors: [] } };
    }
    return admin(query, vars);
  };
  return { ...f, saved, created, renamed };
}

test("a live product follows the supplier's sizes: new ones are added, renamed ones updated and missing ones sold out", async () => {
  const f = liveVariantFixture();
  f.fresh.variants.splice(1, 1);
  f.fresh.variants[1].options = { Size: "3L" };
  f.fresh.variants.push({ id: "4", options: { Size: "4" }, available: true, price: 100, regular: 100, sku: "S4",
    image: "https://example.com/4.jpg" });
  assert.equal((await f.api.refreshLinkedProduct(f.row, false)).live, true);
  assert.deepEqual(f.created.map(v => [v.price, v.optionValues, v.inventoryPolicy, v.inventoryItem.sku, v.mediaSrc]),
    [["110.00", [{ optionName: "Size", name: "4" }], "CONTINUE", "S4", ["https://example.com/4.jpg"]]]);
  assert.deepEqual(JSON.parse(f.created[0].metafields[2].value), { regular: 100, price: 110 });
  assert.deepEqual(f.renamed, [{ id: "variant-3", optionValues: [{ optionName: "Size", name: "3L" }] }]);
  const retired = f.product.variants.nodes.find(v => v.id === "variant-2");
  assert.equal(retired.inventoryPolicy, "DENY");
  assert.equal(retired.availability.value, "out_of_stock");
  assert.deepEqual(f.saved.at(-1).variants.map(v => [v.id, v.options.Size]), [["1", "1"], ["2", "2"], ["3", "3L"], ["4", "4"]]);
  f.created.length = 0;
  await f.api.refreshLinkedProduct(f.row, false);
  assert.deepEqual(f.created, []);
});

test("a product the supplier removed or sold out is marked sold out in every size instead of waiting for review", async () => {
  const f = liveVariantFixture();
  f.row.snapshot.variants.push({ id: "9", options: { Size: "9" }, available: true, price: 100, regular: 100 });
  const { SupplierProductUnavailable } = f.deps["./catalog-model"];
  f.deps["./redback"].scanRedback = async () => { throw new SupplierProductUnavailable("הספק הוריד את המוצר מהאתר שלו."); };
  assert.equal((await f.api.refreshLinkedProduct(f.row, false)).live, true);
  assert(f.product.variants.nodes.every(v => v.inventoryPolicy === "DENY" && v.availability.value === "out_of_stock"));
  assert.deepEqual(f.created, []);
  f.deps["./redback"].scanRedback = async () => { throw new Error("offline"); };
  await assert.rejects(f.api.refreshLinkedProduct(f.row, false), /offline/);
  Object.assign(f.state, { status: "DRAFT", onSite: false });
  f.deps["./redback"].scanRedback = async () => { throw new SupplierProductUnavailable("gone"); };
  await assert.rejects(f.api.refreshLinkedProduct(f.row, true), /אין מה לפרסם/);
});

test("a supplier structure change still stops the product for review", async () => {
  const f = liveVariantFixture();
  for (const v of f.fresh.variants) v.options = { Size: v.options.Size, Color: "Black" };
  f.fresh.variants.push({ id: "4", options: { Size: "4", Color: "Black" }, available: true, price: 100, regular: 100 });
  await assert.rejects(f.api.refreshLinkedProduct(f.row, false), /מבנה המוצר אצל הספק השתנה/);
  assert.deepEqual(f.created, []);
  assert.deepEqual(f.changes, []);
});

test("removal checks the supplier link and queued publication and reports Shopify user errors", async () => {
  const f = fixture();
  f.state.onSite = true;
  f.product.tags = [];
  await assert.rejects(f.api.unpublishLinkedProduct(f.row), /הקישור בין המוצר לספק/);
  f.product.tags = ["supplier:redback"];
  f.tasks.push({intent:"publish",state:"queued"});
  await assert.rejects(f.api.unpublishLinkedProduct(f.row), /בתור לפרסום/);
  assert.deepEqual(f.events, []);
  f.tasks.length = 0;
  f.unpublishErrors.push({message:"Publication could not be removed"});
  await assert.rejects(f.api.unpublishLinkedProduct(f.row), /Publication could not be removed/);
  assert.equal(f.state.onSite, true);
});

test("monitor stock reporting survives a failed verification without repeating the Shopify update", async () => {
  const f = fixture();
  f.state.status = "ACTIVE";
  f.state.onSite = true;
  f.fresh.title = "Boot";
  f.fresh.variants[0].sku = "000123";
  f.product.variants.nodes[0].sku = "000123";
  const monitor = { startedAt: "2026-12-01T12:00:00.000Z", onStockApplied: () => f.events.push("invalidate") };
  const stage = f.deps["./monitor-report"].stageStockUpdate;
  f.deps["./monitor-report"].stageStockUpdate = async (...args) => {
    assert.deepEqual(args[4].map(change => [change.options.Size, change.before, change.after, change.siteAvailable]), [
      ["1",false,true,true], ["2",true,false,false], ["3",true,false,true],
    ]);
    assert.equal(args[4][0].sku, "000123");
    assert.equal(args[5], monitor.startedAt);
    return stage(...args);
  };
  const storefront = f.deps["@/lib/shopify/client"].storefront;
  f.deps["@/lib/shopify/client"].storefront = async () => { throw Error("connection dropped after stock update"); };
  await assert.rejects(f.api.refreshLinkedProduct(f.row, false, monitor), /connection dropped/);
  assert.deepEqual(f.events, ["stage","stock"]);
  f.events.length = 0;
  f.deps["@/lib/shopify/client"].storefront = storefront;
  await f.api.refreshLinkedProduct(f.row, false, monitor);
  assert.deepEqual(f.events, ["verify","record","invalidate","verify","save"]);
  f.events.length = 0;
  await f.api.refreshLinkedProduct(f.row, false, monitor);
  assert.deepEqual(f.events, ["verify","save"]);
});

test("legacy stock scan callbacks are invoked without requiring a monitor object", async () => {
  const f = fixture();
  f.state.status = "ACTIVE";
  f.state.onSite = true;
  await f.api.refreshLinkedProduct(f.row, false, () => f.events.push("invalidate"));
  assert.deepEqual(f.events, ["stock", "verify", "invalidate", "save"]);
});
