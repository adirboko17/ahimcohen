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

const schedule = load("lib/suppliers/monitor-schedule.ts", {});

test("stock report searches the current scan before pagination and includes product images", async () => {
  const domain = "redback.co.il";
  const scan = "2026-12-01T12:00:00.000Z";
  const stockItem = { id: "1", title: "Hiking boots", handle: "boots", image: "https://example.com/boots.jpg", applied_at: scan, changes: [] };
  const requests = [];
  const { readMonitorReport } = load("lib/suppliers/monitor-report.ts", {
    "@/lib/shopify/config": { shopDomain: () => "shop.example" },
    "./catalog-model": { catalogPageSize: 12, supplierKey: name => name === domain ? "redback" : name },
    "./brand": { supplierDefaultBrand: () => undefined },
    "./storage": { supplierRequest: async (...args) => {
      requests.push(args);
      return [{ scan_started_at: scan, scanning: true, total: 25, items: [stockItem] }];
    } },
  });
  assert.deepEqual(await readMonitorReport(domain, "stock", 2, undefined, "0007"),
    { kind: "stock", scan_started_at: scan, scanning: true, total: 25, items: [stockItem], more: true });
  assert.deepEqual(requests, [["rpc/ahim_supplier_stock_report", "POST", {}, {
    p_shop: "shop.example", p_domain: domain, p_supplier: "redback", p_search: "0007", p_limit: 12, p_offset: 12,
  }]]);
});

test("the nightly supplier slot stays at 01:00 Jerusalem time through daylight-saving changes", () => {
  const next = input => schedule.nextNightlyMonitorAt(Date.parse(input));
  assert.equal(next("2026-12-02T22:59:59.000Z"), "2026-12-02T23:00:00.000Z");
  assert.equal(next("2026-12-02T23:00:00.000Z"), "2026-12-03T23:00:00.000Z");
  assert.equal(next("2026-07-02T21:59:59.000Z"), "2026-07-02T22:00:00.000Z");
  assert.equal(next("2026-10-24T21:59:59.000Z"), "2026-10-24T22:00:00.000Z");
  assert.equal(next("2026-10-24T22:20:00.000Z"), "2026-10-25T23:00:00.000Z");
  assert.equal(next("2026-10-24T23:20:00.000Z"), "2026-10-25T23:00:00.000Z");
});

test("supplier scans resume from their checkpoint and hand off to the next site in the nightly queue", async t => {
  const previousEnvironment = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = "production";
  t.after(() => {
    if (previousEnvironment === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previousEnvironment;
  });
  const domain = "www.worker.co.il";
  const baseline = "2026-11-30T12:00:00.000Z";
  const otherDomain = "other.example";
  const rows = new Map([
    [domain, { domain, baseline_at: baseline, monitor_hours: 0, state: "complete", selection: ["17"],
      platform: "woo", discovered_at: new Date(Date.now() + 60000).toISOString(), issues: [{ id: "5" }] }],
    [otherDomain, { domain: otherDomain, state: "queued", run_kind: "pull" }],
  ]);
  const requests = [];
  const reads = [];
  const refreshed = [];
  const continuations = [];
  const linkedIds = Array.from({ length: 13 }, (_, index) => String(index + 1).padStart(2, "0"));
  const wallClock = Date.now;
  let elapsed = 0;
  let slow = false;
  t.mock.method(Date, "now", () => wallClock() + elapsed);
  let sourceUnavailable = false;
  let lockOwner = null;
  const sites = load("lib/suppliers/sites.ts", {
    "./monitor-schedule": schedule,
    "./catalog-model": { catalogPageSize: 12, descendants: selection => selection },
    "@/lib/shopify/config": { shopDomain: () => "shop.example" },
    "@vercel/queue": { send: async (...args) => continuations.push(args) },
    "./import-queue": { processNextImport: async () => {} },
    "./public-source": { sourceReader: async () => {
      if (sourceUnavailable) throw new Error("Supplier unavailable");
    } },
    "./woocommerce": { catalogPage: async () => ({ products: [], total: 0, pages: 0, more: false }) },
    "./category-review-cache": { readSupplierCategoryReport: async () => {} },
    "./publication": { refreshLinkedProduct: async (row, publish, monitor) => {
      assert.equal(publish, false);
      assert.equal(monitor.startedAt, rows.get(domain).pull_started_at);
      refreshed.push(row.source_id);
      if (slow) elapsed += 15_000;
    } },
    "./storage": {
      shopFilter: () => ({ shop_domain: "eq.shop.example" }),
      previews: async (supplier, filters) => {
        reads.push(supplier);
        if (supplier !== domain) return [];
        return linkedIds.filter(id => !filters.source_id || id > filters.source_id.slice(3))
          .slice(0, Number(filters.limit)).map(source_id => ({ source_id }));
      },
      supplierRequest: async (table, method, filters, update) => {
        if (table === "ahim_admin_settings") {
          if (method === "POST") {
            assert.equal(update.shop_domain, "supplier-monitor:shop.example");
            return [];
          }
          assert.equal(filters.shop_domain, "eq.supplier-monitor:shop.example");
          if (update.writer && lockOwner) return [];
          if (update.writer === null) assert.equal(filters.writer, "eq." + lockOwner);
          lockOwner = update.writer;
          return [{ shop_domain: "supplier-monitor:shop.example" }];
        }
        assert.equal(table, "ahim_supplier_sites");
        assert.equal(filters.shop_domain, "eq.shop.example");
        assert.equal(filters.removed_at, "is.null");
        if (method === "GET" && !filters.domain) {
          return [...rows.values()].filter(row => (!filters.run_kind || filters.run_kind === "eq." + row.run_kind) &&
            (filters.state === "in.(complete,failed)" ? ["complete", "failed"].includes(row.state) &&
              Date.parse(row.next_monitor_at) > Date.now() :
              ["queued", "running"].includes(row.state))).map(row => ({ ...row }));
        }
        const row = rows.get(filters.domain.slice(3));
        if (!row) return [];
        if (method === "GET") {
          if (filters.state === "eq.queued" && (row.state !== "queued" || row.lease_until !== null ||
            filters.run_kind !== "eq." + row.run_kind || filters.pull_started_at !== "eq." + row.pull_started_at)) return [];
          return [{ ...row }];
        }
        requests.push({ filters, update });
        const busy = row.state === "queued" || row.state === "running";
        if (filters.state === "not.in.(queued,running)" && busy) return [];
        if (filters.baseline_at && filters.baseline_at !== "eq." + row.baseline_at) return [];
        if (filters.run_kind && filters.run_kind !== "eq." + row.run_kind) return [];
        if (filters.pull_started_at && filters.pull_started_at !== "eq." + row.pull_started_at) return [];
        if (filters.state === "in.(queued,running)" && !busy) return [];
        const legacyTriggerFires = row.state === "running" && ["complete", "failed"].includes(update.state);
        Object.assign(row, update);
        if (legacyTriggerFires) row.next_monitor_at = new Date(Date.now() + 86_400_000).toISOString();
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
  assert.deepEqual(reads, [domain, domain, domain, domain]);
  assert.deepEqual(refreshed, linkedIds);
  assert.equal(site.phase, "catalog");
  assert.equal(rows.get(otherDomain).state, "queued");
  assert.equal(site.state, "complete");
  assert.equal(site.next_monitor_at, schedule.nextNightlyMonitorAt(Date.parse(site.finished_at)));
  assert.equal(continuations.length, 0);

  rows.delete(otherDomain);
  Object.assign(site, { state: "queued", phase: "linked", linked_cursor: "", next_monitor_at: null, attempts: 0 });
  slow = true;
  refreshed.length = 0;
  await sites.processCatalogJobs();
  assert.equal(site.state, "queued");
  assert.equal(site.phase, "linked");
  assert.equal(site.linked_cursor, "04");
  assert.ok(site.pull_sampled_at);
  assert.deepEqual(refreshed, linkedIds.slice(0, 4));
  assert.equal(continuations.length, 1);
  const [topic, continuation, options] = continuations[0];
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, "../vercel.json"), "utf8"));
  const workerRoute = "app/api/queues/supplier-monitor/route.ts";
  assert.equal(topic, config.functions[workerRoute].experimentalTriggers[0].topic);
  assert.deepEqual(continuation, { domain, startedAt: site.pull_started_at });
  assert.match(options.idempotencyKey, /^[a-f0-9]{64}$/);

  slow = false;
  elapsed = 0;
  const { POST: deliverContinuation } = load(workerRoute, {
    "@/lib/suppliers/sites": sites, "@vercel/queue": { handleCallback: callback => callback },
  });
  await deliverContinuation({ domain, startedAt: "2026-01-01T00:00:00.000Z" });
  assert.deepEqual(refreshed, linkedIds.slice(0, 4));
  await deliverContinuation(continuation);
  assert.equal(site.state, "complete");
  assert.deepEqual(refreshed, linkedIds);

  // The scheduled job clears its due date while the current scan is being processed.
  Object.assign(site, { state: "queued", next_monitor_at: null, attempts: 0 });
  sourceUnavailable = true;
  for (let expectedAttempts = 1; expectedAttempts <= 2; expectedAttempts++) {
    await sites.processCatalogJobs();
    assert.equal(site.state, "queued");
    assert.equal(site.attempts, expectedAttempts);
    assert.equal(site.next_monitor_at, null);
    site.lease_until = new Date(Date.now() - 1000).toISOString();
  }
  const start = Date.now();
  await sites.processCatalogJobs();
  assert.equal(site.state, "failed");
  assert.equal(site.monitor_hours, 24);
  assert.equal(site.next_monitor_at, schedule.nextNightlyMonitorAt(start));

  const fresh = { domain: "new.example", state: "idle", baseline_at: null, monitor_hours: 0,
    platform: "woo", categories: [], discovered_at: new Date(Date.now() + 60000).toISOString() };
  rows.set(fresh.domain, fresh);
  sourceUnavailable = false;
  await sites.queuePull(fresh, true, [], {});
  await sites.processCatalogJobs();
  assert.equal(fresh.state, "complete");
  assert.equal(fresh.monitor_hours, 24);
  assert.equal(fresh.next_monitor_at, schedule.nextNightlyMonitorAt(Date.parse(fresh.finished_at)));
  assert.equal(continuations.length, 1);

  const run = new Date().toISOString();
  const nightly = { run_kind: "monitor", state: "queued", phase: "linked", pull_started_at: run,
    lease_until: null, next_monitor_at: null, linked_cursor: "", baseline_at: baseline, monitor_hours: 24,
    issues: [], attempts: 0, selection: [], categories: [], pull_all: true, cursor_page: 1, pulled: 0,
    pull_checked: 0, platform: "woo", discovered_at: new Date(Date.now() + 60_000).toISOString() };
  const redback = { ...nightly, domain: "redback.co.il" };
  const outline = { ...nightly, domain: "www.outline.co.il" };
  rows.set(redback.domain, redback);
  rows.set(outline.domain, outline);
  Object.assign(site, nightly);

  await deliverContinuation({ domain: redback.domain, startedAt: run });
  assert.equal(redback.state, "queued");
  await Promise.all([sites.processCatalogJobs(), sites.processCatalogJobs()]);
  assert.equal(site.state, "complete");
  assert.equal(redback.state, "queued");
  assert.equal(outline.state, "queued");
  assert.equal(continuations.at(-1)[1].domain, redback.domain);
  await deliverContinuation(continuations.at(-1)[1]);
  assert.equal(redback.state, "complete");
  assert.equal(outline.state, "queued");
  assert.equal(continuations.at(-1)[1].domain, outline.domain);
  await deliverContinuation(continuations.at(-1)[1]);
  assert.equal(outline.state, "complete");
  assert.equal(lockOwner, null);
  assert.equal(redback.next_monitor_at, outline.next_monitor_at);
});
