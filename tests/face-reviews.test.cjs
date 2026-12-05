const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const drafts = require("../lib/admin/face-review-batch.json");

function load(file, deps) {
  const compiled = ts.transpileModule(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const module = { exports: {} };
  new Function("module", "exports", "require", compiled)(module, module.exports, name => name in deps ? deps[name] : require(name));
  return module.exports;
}
const reviews = load("lib/admin/face-reviews.ts", { "./face-review-batch.json": drafts,
  "./face-review-issues.json": require("../lib/admin/face-review-issues.json") });
const draft = drafts[0];
test("preparing a new revision preserves a prior approval until the next decision", () => {
  const revision = { ...draft, previousIds: ["previous", "first"] };
  assert.equal(reviews.approvedRevision(revision, {first: "approved"}), "first");
  assert.equal(reviews.approvedRevision(revision, {first: "approved", previous: "rejected"}), undefined);
  assert.equal(reviews.approvedRevision(revision, {previous: "approved", [draft.id]: "approved"}), draft.id);
  assert.equal(reviews.approvedRevision(revision, {previous: "approved", [draft.id]: "rejected"}), undefined);
});
const original = { id: draft.productId, imgs: [draft.source, "other"], choices: [{ image: draft.source }],
  colorGalleries: { blue: [draft.source] }, saleVariant: { image: draft.source } };
test("private review revisions have unique content-addressed names", () => {
  assert.ok(drafts.length >= 10);
  assert.equal(new Set(drafts.map(d => d.id)).size, drafts.length);
  for (const d of drafts) {
    assert.match(d.id, /^[a-z0-9-]+-[a-f0-9]{12}$/);
  }
});
test("an approved color image follows its verified merged product", () => {
  const merged = drafts.find(item => item.sourceProductId);
  const products = [merged.productId, merged.sourceProductId, "unrelated"].map(id => ({id, imgs: [merged.source]}));
  const result = reviews.applyApprovedFaces(products, {[merged.id]: "approved"});
  assert.deepEqual(result.map(p => p.imgs[0]), [reviews.faceImageUrl(merged.id), reviews.faceImageUrl(merged.id), merged.source]);
});
test("approval replaces only the reviewed product and exact source revision in all gallery types", () => {
  const unrelated = { ...original, id: "different-product" };
  const items = [original, unrelated];
  assert.equal(reviews.applyApprovedFaces(items), items);
  assert.equal(reviews.applyApprovedFaces(items, { [draft.id]: "rejected" }), items);
  const approved = { [draft.id]: "approved" };
  const [item, untouched] = reviews.applyApprovedFaces(items, approved);
  const src = reviews.faceImageUrl(draft.id);
  assert.deepEqual(item.imgs, [src, "other"]);
  assert.equal(item.colorGalleries.blue[0], src);
  assert.equal(item.choices[0].image, src);
  assert.equal(item.saleVariant.image, src);
  assert.equal(untouched, unrelated);
  assert.equal(original.imgs[0], draft.source);
  const updated = { ...original, imgs: [draft.source + "2"] };
  assert.deepEqual(reviews.applyApprovedFaces([updated], approved)[0].imgs, updated.imgs);
});
test("public image access follows saved approval, rejection and admin preview", async () => {
  const store = {};
  let admin = false;
  const { GET } = load("app/admin/face-reviews/image/[id]/route.ts", {
    "@/lib/admin/access": { isAdmin: async () => admin },
    "@/lib/admin/database": { adminRequest: async key => {
      assert.ok(key.startsWith("/storage/v1/object/authenticated/ahim-face-reviews/test-shop/"));
      return new Response(new Uint8Array([1, 2]));
    } },
    "@/lib/shopify/config": { shopDomain: () => "test-shop" },
    "@/lib/admin/storage": { readAdminStore: async () => store },
    "@/lib/admin/face-reviews": reviews,
  });
  const get = (id, prefix = "/admin/face-reviews/image/") => GET(new Request("http://localhost" + prefix + id), { params: Promise.resolve({ id }) });
  assert.equal((await get(draft.id)).status, 404);
  admin = true;
  assert.equal((await get(draft.id, "/media/face-reviews/")).status, 404);
  assert.equal((await get(draft.id)).headers.get("content-type"), "image/webp");
  admin = false;
  store.faceDecisions = { [draft.id]: "approved" };
  assert.equal((await get(draft.id)).status, 200);
  store.faceDecisions[draft.id] = "rejected";
  assert.equal((await get(draft.id)).status, 404);
  assert.equal((await get("../anything")).status, 404);
});
test("decision handler requires explicit admin approval, rejects stale writes and supports withdrawal", async () => {
  let admin = false, sameOrigin = false;
  const store = {}, products = [original];
  const { POST } = load("app/admin/face-reviews/route.ts", {
    "next/cache": { revalidatePath() {} },
    "@/lib/admin/access": { isAdmin: async () => admin },
    "@/lib/admin/request-origin": { adminRequestOrigin: () => sameOrigin },
    "@/lib/admin/storage": { changeAdminStore: fn => fn(store), AdminEditBusy: class extends Error {} },
    "@/lib/admin/face-reviews": reviews, "@/lib/shopify/load-catalog": { loadShopCatalog: async () => ({ products }) },
  });
  const submit = (decision, expected) => POST(new Request("http://localhost/admin/face-reviews",
    { method: "POST", body: new URLSearchParams({ id: draft.id, decision, expected }) }));
  assert.equal((await submit("approved","pending")).status,403);
  sameOrigin = true;
  assert.equal((await submit("approved","pending")).status,401);
  admin = true;
  const issue = require("../lib/admin/face-review-issues.json").find(item => item.draftId);
  if (issue) {
    const held = await POST(new Request("http://localhost/admin/face-reviews", { method: "POST",
      body: new URLSearchParams({ id: issue.draftId, decision: "approved", expected: "pending" }) }));
    assert.equal(held.status, 409);
    assert.match((await held.json()).message, /עריכה נוספת/);
  }
  assert.equal((await submit("approved","pending")).status,200);
  assert.equal((await submit("approved","pending")).status,200);
  assert.equal((await submit("rejected","pending")).status,409);
  assert.equal(store.faceDecisions[draft.id],"approved");
  assert.equal((await submit("rejected","approved")).status,200);
  products.length = 0;
  assert.equal((await submit("approved","rejected")).status,409);
  assert.equal(store.faceDecisions[draft.id],"rejected");
});
