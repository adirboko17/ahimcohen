const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

function load(file, dependencies) {
  const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function("require", "exports", outputText)(id => dependencies[id] ?? (id.startsWith("node:") ? require(id) : {}), exports);
  return exports;
}

test("supplier scans start immediately and renew daily monitoring after success or exhausted retries", async () => {
  const domain = "supplier.example";
  const baseline = "2026-11-30T12:00:00.000Z";
  const otherDomain = "other.example";
  const rows = new Map([
    [domain, { domain, baseline_at: baseline, monitor_hours: 0, state: "complete", selection: ["17"],
      platform: "woo", discovered_at: new Date(Date.now() + 60000).toISOString(), issues: [{ id: "5" }] }],
    [otherDomain, { domain: otherDomain, state: "queued" }],
  ]);
  const requests = [];
  const reads = [];
  let sourceUnavailable = false;
  const sites = load("lib/suppliers/sites.ts", {
    "./catalog-model": { catalogPageSize: 12, descendants: selection => selection },
    "./public-source": { sourceReader: async () => {
      if (sourceUnavailable) throw new Error("Supplier unavailable");
    } },
    "./woocommerce": { catalogPage: async () => ({ products: [], total: 0, pages: 0, more: false }) },
    "./category-review-cache": { readSupplierCategoryReport: async () => {} },
    "./storage": {
      shopFilter: () => ({ shop_domain: "eq.shop.example" }),
      previews: async supplier => { reads.push(supplier); return []; },
      supplierRequest: async (table, method, filters, update) => {
        assert.equal(table, "ahim_supplier_sites");
        assert.equal(filters.shop_domain, "eq.shop.example");
        assert.equal(filters.removed_at, "is.null");
        const row = rows.get(filters.domain.slice(3));
        if (!row) return [];
        if (method === "GET") return [{ ...row }];
        requests.push({ filters, update });
        const busy = row.state === "queued" || row.state === "running";
        if (filters.state === "not.in.(queued,running)" && busy) return [];
        if (filters.baseline_at && filters.baseline_at !== "eq." + row.baseline_at) return [];
        if (filters.state === "in.(queued,running)" && !busy) return [];
        Object.assign(row, update);
        return [{ ...row }];
      },
    },
  });
  const callbacks = [];
  let registrations = 0;
  const { POST } = load("app/admin/suppliers/route.ts", {
    "@/lib/admin/access": { isAdmin: async () => true },
    "@/lib/admin/request-origin": { adminRequestOrigin: request => !request.headers.has("x-wrong-origin") },
    "@/lib/suppliers/public-source": { normalizeDomain: value => value },
    "@/lib/suppliers/cloud-worker": { registerCloudWorker: async () => { registrations++; } },
    "@/lib/suppliers/sites": sites,
    "next/server": { after: callback => callbacks.push(callback) },
  });
  function scan(supplier, headers) {
    const body = new FormData();
    body.set("action", "monitor-now");
    if (supplier) body.set("domain", supplier);
    return POST(new Request("https://shop.example/admin/suppliers", { method: "POST", body, headers }));
  }

  assert.equal((await scan(domain, { "x-wrong-origin": "1" })).status, 403);
  assert.equal((await scan()).status, 422);
  assert.equal(registrations, 0);
  const [first, duplicate] = await Promise.all([scan(domain), scan(domain)]);
  assert.deepEqual([first.status, duplicate.status].sort(), [202, 422]);
  assert.equal(callbacks.length, 1);
  const site = rows.get(domain);
  assert.equal(site.state, "queued");
  assert.equal(site.run_kind, "monitor");
  assert.equal(site.phase, "linked");
  assert.equal(site.baseline_at, baseline);
  assert.equal(site.monitor_hours, 24);
  assert.deepEqual(site.selection, ["17"]);
  assert.deepEqual(site.issues, []);
  assert.equal(requests[0].filters.baseline_at, "eq." + baseline);

  await callbacks[0]();
  assert.deepEqual(reads, [domain]);
  assert.equal(site.phase, "catalog");
  assert.equal(rows.get(otherDomain).state, "queued");

  await sites.startQueuedSupplierScan(domain);
  assert.equal(site.state, "complete");
  assert.equal(Date.parse(site.next_monitor_at) - Date.parse(site.finished_at), 24 * 60 * 60 * 1000);

  // The scheduled job clears its due date while the current scan is being processed.
  Object.assign(site, { state: "queued", next_monitor_at: null, attempts: 0 });
  sourceUnavailable = true;
  for (let expectedAttempts = 1; expectedAttempts <= 2; expectedAttempts++) {
    await sites.startQueuedSupplierScan(domain);
    assert.equal(site.state, "queued");
    assert.equal(site.attempts, expectedAttempts);
    assert.equal(site.next_monitor_at, null);
    site.lease_until = new Date(Date.now() - 1000).toISOString();
  }
  const start = Date.now();
  await sites.startQueuedSupplierScan(domain);
  assert.equal(site.state, "failed");
  assert.equal(site.monitor_hours, 24);
  const next = Date.parse(site.next_monitor_at);
  assert.ok(next >= start + 24 * 60 * 60 * 1000 && next <= Date.now() + 24 * 60 * 60 * 1000);

  const fresh = { domain: "new.example", state: "idle", baseline_at: null, monitor_hours: 0,
    platform: "woo", categories: [], discovered_at: new Date(Date.now() + 60000).toISOString() };
  rows.set(fresh.domain, fresh);
  sourceUnavailable = false;
  await sites.queuePull(fresh, true, [], {});
  await sites.startQueuedSupplierScan(fresh.domain);
  assert.equal(fresh.state, "complete");
  assert.equal(fresh.monitor_hours, 24);
  assert.equal(Date.parse(fresh.next_monitor_at) - Date.parse(fresh.finished_at), 24 * 60 * 60 * 1000);
});
