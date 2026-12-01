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

test("a manual scan starts the selected supplier's monitor job when daily monitoring is off", async () => {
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
  const sites = load("lib/suppliers/sites.ts", {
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
        if (filters.state === "not.in.(queued,running)" && (busy || filters.baseline_at !== "eq." + row.baseline_at)) return [];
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
  assert.equal(site.monitor_hours, 0);
  assert.deepEqual(site.selection, ["17"]);
  assert.deepEqual(site.issues, []);
  assert.equal(requests[0].filters.baseline_at, "eq." + baseline);

  await callbacks[0]();
  assert.deepEqual(reads, [domain]);
  assert.equal(site.phase, "catalog");
  assert.equal(rows.get(otherDomain).state, "queued");
});
