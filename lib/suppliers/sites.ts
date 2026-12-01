import "server-only";
import { processNextImport } from "./import-queue";
import { createHash, randomUUID } from "node:crypto";
import { revalidateTag } from "next/cache";
import { shopDomain } from "@/lib/shopify/config";
import { catalogPageSize, descendants, type Site } from "./catalog-model";
import { canonicalDomain, sourceReader } from "./public-source";
import { catalogPage, discoverCategories, readWooProduct, wooThumbnail } from "./woocommerce";
import { discoverShopify, indexShopifyPage, readShopifyProduct } from "./shopify-source";
import { markScanError, previews, savePreview, shopFilter, supplierRequest } from "./storage";

const sitesTable = "ahim_supplier_sites";
const dailyMonitorHours = 24;
const nextDailyMonitorAt = (now: number) => new Date(now + dailyMonitorHours * 60 * 60 * 1000).toISOString();
const monitorWorkWindowMs = 45_000;
const maxMonitorRounds = 12;
const monitorContinuationTopic = "supplier-monitor-continue";
// The staging index is only needed by the worker. Keep it out of admin responses and client props.
const publicColumns = "domain,removed_at,platform,currency,monitor_hours,next_monitor_at,last_monitor_ok,baseline_at,run_kind,phase,linked_cursor,index_group,index_page,categories,mappings,selection,pull_all,percent,state,cursor_page,page_count,pulled,pull_started_at,pull_sampled_at,pull_checked,pull_total,issues,last_error,discovered_at,finished_at,lease_until,attempts";
const where = (domain: string) => ({ ...shopFilter(), domain: "eq." + domain, removed_at: "is.null" });
export function listSites() {
  return supplierRequest<Site>(sitesTable, "GET", { ...shopFilter(), select: publicColumns, removed_at: "is.null", order: "domain" });
}
export async function getSite(domain: string) {
  const [site] = await supplierRequest<Site>(sitesTable, "GET", { ...where(domain), select: publicColumns });
  if (!site) throw new Error("האתר אינו ברשימת הספקים.");
  return site;
}
async function updateSite(
  domain: string,
  values: Partial<Site> & { lease?: string | null },
  filters: Record<string, string> = {},
) {
  return supplierRequest<Site>(sitesTable, "PATCH", { ...where(domain), ...filters }, values);
}
const message = (e: unknown) => (e instanceof Error ? e.message : "קריאת הספק נכשלה.");
const retryAt = (e: unknown) => e instanceof Error && "retryAt" in e && typeof e.retryAt === "string" ? e.retryAt : null;
export async function discoverSite(input: string) {
  const domain = await canonicalDomain(input);
  const [site] = await supplierRequest<Pick<Site, "baseline_at" | "next_monitor_at">>(
    sitesTable,
    "POST",
    { on_conflict: "shop_domain,domain" },
    { shop_domain: shopDomain(), domain, removed_at: null, monitor_hours: dailyMonitorHours },
    "resolution=merge-duplicates,return=representation",
  );
  try {
    let source: Pick<Site,"categories"|"platform"|"currency">;
    try {
      source = { categories: await discoverCategories(domain), platform: "woo", currency: null };
    } catch (e) {
      if (retryAt(e)) throw e;
      source = await discoverShopify(await sourceReader(domain));
    }
    const saved = await updateSite(domain, { ...source, discovered_at: new Date().toISOString(), last_error: null,
      ...(site?.baseline_at && !site.next_monitor_at ? { next_monitor_at: nextDailyMonitorAt(Date.now()) } : {}) },
      { state: "not.in.(queued,running)" });
    if (!saved.length) throw new Error("רשימת האוספים תוכל להתעדכן בסיום המשיכה.");
    return domain;
  } catch (e) {
    await updateSite(domain, { last_error: message(e) });
    throw e;
  }
}
export async function removeSite(domain: string) {
  await updateSite(domain, { removed_at: new Date().toISOString(), state: "idle", monitor_hours: 0, next_monitor_at: null,
    source_index: {}, lease: null, lease_until: null });
}
export async function queueMonitorScan(site: Site) {
  if (!site.baseline_at) throw new Error("יש להשלים משיכת קטלוג ראשונה לפני סריקה ידנית.");
  const startedAt = new Date().toISOString();
  const rows = await updateSite(site.domain, {
    state: "queued", run_kind: "monitor", phase: "linked", monitor_hours: dailyMonitorHours,
    linked_cursor: "", index_group: 0, index_page: 1, source_index: {},
    cursor_page: 1, page_count: 0, pulled: 0, pull_checked: 0, pull_total: null,
    pull_started_at: startedAt, pull_sampled_at: null, finished_at: null,
    issues: [], last_error: null, attempts: 0, lease: null, lease_until: null, next_monitor_at: null,
  }, { baseline_at: "eq." + site.baseline_at, state: "not.in.(queued,running)", select: "domain" });
  if (!rows.length) throw new Error("כבר מתבצעת סריקה או שמצב הקטלוג השתנה. רעננו את המסך.");
  return startedAt;
}
export async function queuePull(site: Site, all: boolean, ids: string[], mappings: Record<string, string[]>) {
  if (!site.discovered_at || (!all && !ids.length) || ids.some((id) => !site.categories.some((c) => c.id === id)))
    throw new Error("בחרו קטגוריות תקינות למשיכה.");
  const rows = await updateSite(
    site.domain,
    {
      pull_all: all,
      selection: ids,
      mappings,
      state: "queued",
      run_kind: "pull", phase: site.platform === "shopify" ? "index" : "catalog",
      source_index: {}, index_group: 0, index_page: 1, linked_cursor: "",
      baseline_at: null,
      monitor_hours: dailyMonitorHours,
      next_monitor_at: null,
      cursor_page: 1,
      page_count: 0,
      pulled: 0,
      pull_checked: 0,
      pull_total: null,
      pull_started_at: new Date().toISOString(),
      pull_sampled_at: null,
      issues: [],
      last_error: null,
      finished_at: null,
      attempts: 0,
      lease: null,
      lease_until: null,
    },
    { state: "not.in.(queued,running)" },
  );
  if (!rows.length) throw new Error("כבר מתבצעת משיכת קטלוג.");
}
export async function saveMappings(site: Site, mappings: Record<string, string[]>) {
  const rows = await updateSite(site.domain, { mappings }, { discovered_at: "eq." + site.discovered_at });
  if (!rows.length) throw new Error("רשימת הקטגוריות השתנתה. רעננו את המסך.");
}
export async function addCategoryMapping(site: Site, categoryId: string, collectionId: string, run: string) {
  if (site.pull_started_at !== run || !site.categories.some(category => category.id === categoryId)) {
    throw new Error("קטגוריית הספק השתנתה מאז המשיכה.");
  }
  const current = site.mappings[categoryId] ?? [];
  if (current.includes(collectionId)) return;
  const rows = await updateSite(site.domain, { mappings: { ...site.mappings, [categoryId]: [collectionId, ...current] } }, {
    state: "not.in.(queued,running)", pull_started_at: "eq." + run,
    discovered_at: "eq." + site.discovered_at, mappings: "eq." + JSON.stringify(site.mappings), select: "domain",
  });
  if (!rows.length) throw new Error("מיפוי הקטגוריות התעדכן. פתחו את בחירת הקטגוריות ורעננו את השיוך.");
}
export async function setPercent(domain: string, percent: number) {
  if (!Number.isFinite(percent) || percent < -100) throw new Error("אחוז שינוי לא תקין.");
  await updateSite(domain, { percent });
}
type CatalogJob = Pick<Site, "domain" | "run_kind"> & { pull_started_at?: string | null };
async function runPage({ domain, run_kind, pull_started_at }: CatalogJob, onStockApplied: () => void) {
  const token = randomUUID();
  const lease = () => new Date(Date.now() + 180000).toISOString();
  const [site] = await updateSite(
    domain,
    { state: "running", monitor_hours: dailyMonitorHours, lease: token, lease_until: lease() },
    {
      state: "in.(queued,running)",
      or: `(lease_until.is.null,lease_until.lt.${new Date().toISOString()})`,
      ...(run_kind && { run_kind: "eq." + run_kind }),
      ...(pull_started_at !== undefined && { pull_started_at: pull_started_at ? "eq." + pull_started_at : "is.null" }),
    },
  );
  if (!site) return false;
  const owned = { lease: "eq." + token };
  try {
    const firstPage = site.phase !== "linked" && site.cursor_page === 1 && (site.platform === "woo" ||
      (site.phase === "index" && site.index_group === 0 && site.index_page === 1));
    if (firstPage && site.pull_started_at && (!site.discovered_at || Date.parse(site.discovered_at) < Date.parse(site.pull_started_at))) {
      const source = site.platform === "shopify"
        ? await discoverShopify(await sourceReader(domain))
        : { categories: await discoverCategories(domain) };
      const refreshed = { ...source, discovered_at: new Date().toISOString() };
      const saved = await updateSite(domain, { ...refreshed, lease_until: lease() }, { ...owned, select: "domain" });
      if (!saved.length) return false;
      Object.assign(site, refreshed);
    }
    if (site.phase === "linked") {
      const linked = await previews(domain, { shopify_product_id: "not.is.null", order: "source_id", limit: "4",
        ...(site.linked_cursor ? { source_id: "gt." + site.linked_cursor } : {}) });
      const issues = [...site.issues];
      for (const row of linked) {
        if (!(await updateSite(domain, { lease_until: lease() }, { ...owned, select:"domain" })).length) return false;
        try {
          const { refreshLinkedProduct } = await import("./publication");
          await refreshLinkedProduct(row, false, site.run_kind === "monitor" ? onStockApplied : undefined);
        } catch (e) {
          if (retryAt(e)) throw e;
          if (!site.excluded_ids?.includes(row.source_id))
            issues.push({ id: row.source_id, title: row.snapshot.title, image: row.snapshot.images[0], message: message(e) });
        }
        if (!(await updateSite(domain, { linked_cursor: row.source_id, issues, pull_sampled_at: new Date().toISOString() },
          { ...owned, select:"domain" })).length) return false;
      }
      const nextPhase = linked.length === 4 ? "linked" : site.platform === "shopify" ? "index" : "catalog";
      const saved = await updateSite(domain, { state: "queued", phase: nextPhase,
        ...(nextPhase === "linked" ? {} : { pull_sampled_at: null }),
        lease: null, lease_until: null, attempts: 0, last_error: null }, { ...owned, select: "domain" });
      return saved.length > 0;
    }
    const read = await sourceReader(domain);
    if (site.phase === "index") {
      for (let i=0; i<6; i++) {
        const next = await indexShopifyPage(read, site);
        const release = i === 5 && next.phase !== "catalog";
        const found = Object.keys(next.source_index ?? site.source_index ?? {}).length;
        const saved = await updateSite(domain, { ...next, pull_total: found, pull_sampled_at: new Date().toISOString(), attempts:0, last_error:null,
          ...(release ? { state:"queued", lease:null, lease_until:null } : { lease_until:lease() }) },
          { ...owned, select:"domain" });
        if (!saved.length) return false;
        if (release) return true;
        Object.assign(site, next, { attempts: 0 });
        if (next.phase === "catalog") break;
      }
    }
    const selected = new Set(descendants(site.selection, site.categories));
    const offset = (site.cursor_page - 1) * catalogPageSize;
    async function sourcePage() {
      if (site.platform === "shopify") {
        const index = site.source_index || {};
        const ids = Object.keys(index).sort();
        const products = ids.slice(offset,offset + catalogPageSize).map(id => {
          const entry = index[id];
          return { id, name: entry.title || entry.handle, image: entry.image, read: () => readShopifyProduct(read, domain, id, site.currency!,
            site.pull_all ? [] : site.categories.filter(c => entry.categories.includes(c.id)), site.categories) };
        });
        return { products, total: ids.length, pages: Math.ceil(ids.length / catalogPageSize), more: offset + products.length < ids.length };
      }
      if (!site.pull_all && !selected.size) return { products: [], total: 0, pages: 0, more: false };
      const woo = await catalogPage(read, site.cursor_page, site.pull_all ? [] : [...selected]);
      return { ...woo, products: woo.products.map(p => ({ id:String(p.id), name:p.name, image: wooThumbnail(p, domain),
        read: site.pull_all || p.categories.some(c => selected.has(String(c.id))) ? () => readWooProduct(read, domain, p) : null })) };
    }
    const page = await sourcePage();
    const pageIds = page.products.map(p => p.id);
    const linked = pageIds.length ? await previews(domain, {
      source_id: "in.(" + pageIds.join(",") + ")", shopify_product_id: "not.is.null",
    }) : [];
    const linkedById = new Map(linked.map(row => [row.source_id, row]));
    // Legacy pulls already in flight can report counts immediately, but have no reliable start time.
    const sampled = (checked: number) => ({
      pull_checked: Math.max(site.pull_checked, checked),
      pull_sampled_at: new Date().toISOString(),
    });
    let pulled = site.pulled;
    const issues = [...site.issues];
    for (const [index, p] of page.products.entries()) {
      const progress = { ...sampled(offset + index), lease_until: lease(), page_count: page.pages, pull_total: page.total };
      if (!(await updateSite(domain, progress, { ...owned, select: "domain" })).length) return false;
      if (!p.read || site.excluded_ids?.includes(p.id) || (site.run_kind === "monitor" && linkedById.get(p.id)?.draft_snapshot?.wooFamily)) continue;
      let snapshot;
      try {
        snapshot = await p.read();
      } catch (first) {
        if (retryAt(first)) throw first;
        try {
          snapshot = await p.read();
        } catch (e) {
          if (retryAt(e)) throw e;
          await markScanError(domain, String(p.id), message(e));
          issues.push({ id: String(p.id), title: p.name, image: p.image, message: message(e), categories: site.source_index?.[p.id]?.categories });
          continue;
        }
      }
      const row = linkedById.get(snapshot.id);
      if (row && site.run_kind !== "monitor") {
        try {
          const { refreshLinkedProduct } = await import("./publication");
          const result = await refreshLinkedProduct(row, false, undefined, snapshot);
          if (result.live) onStockApplied();
        } catch (error) {
          if (retryAt(error)) throw error;
          issues.push({ id: p.id, title: p.name, image: p.image, message: message(error) });
          continue;
        }
      } else if (!row || !issues.some(issue => issue.id === row.source_id)) {
        // Keep catalog categories, but preserve the previous price baseline when a linked scan failed.
        await savePreview(snapshot, site.run_kind === "monitor" && !site.baseline_exceptions?.includes(p.id));
      }
      pulled++;
    }
    const finishedAt = page.more ? null : Date.now();
    const monitorReady = site.baseline_at || (site.run_kind === "pull" && (pulled > 0 || issues.length === 0));
    const saved = await updateSite(
      domain,
      {
        state: page.more ? "queued" : "complete",
        cursor_page: site.cursor_page + 1,
        ...sampled(offset + page.products.length),
        pull_total: page.total,
        page_count: page.pages,
        pulled,
        issues,
        lease: null,
        lease_until: null,
        attempts: 0,
        last_error: null,
        finished_at: finishedAt === null ? null : new Date(finishedAt).toISOString(),
        ...(finishedAt === null ? {} : {
          source_index: {},
          next_monitor_at: monitorReady ? nextDailyMonitorAt(finishedAt) : null,
        }),
      },
      owned,
    );
    if (!page.more && saved.length && site.pull_started_at) {
      try {
        const { readSupplierCategoryReport } = await import("./category-review-cache");
        await readSupplierCategoryReport(site);
      } catch (error) {
        console.error("Supplier category report failed after pull", site.domain, message(error));
      }
    }
    return page.more;
  } catch (e) {
    const attempts = site.attempts + 1;
    const retry = attempts < 3;
    await updateSite(
      domain,
      {
        state: retry ? "queued" : "failed",
        attempts,
        last_error: message(e),
        lease: null,
        lease_until: retry ? retryAt(e) ?? new Date(Date.now() + attempts * 10000).toISOString() : null,
        ...(!retry && site.baseline_at ? { next_monitor_at: nextDailyMonitorAt(Date.now()) } : {}),
      },
      owned,
    );
    return false;
  }
}
async function processScanBatches(jobs: CatalogJob[]) {
  let stockApplied = false;
  const deadline = Date.now() + monitorWorkWindowMs;
  try {
    let roundJobs = jobs;
    for (let round = 0; roundJobs.length && round < maxMonitorRounds; round++) {
      const more: CatalogJob[] = [];
      for (const [index, job] of roundJobs.entries()) {
        if (round > 0 && Date.now() >= deadline) return [...more, ...roundJobs.slice(index)];
        if (await runPage(job, () => { stockApplied = true; }) && job.run_kind === "monitor") more.push(job);
      }
      roundJobs = more;
    }
    return roundJobs;
  } finally {
    if (stockApplied) revalidateTag("shop-catalog");
  }
}
export type MonitorContinuation = { domain: string; startedAt: string | null };
async function enqueueMonitorContinuations(jobs: CatalogJob[]) {
  if (process.env.VERCEL_ENV !== "production") return;
  await Promise.all(jobs.map(async job => {
    try {
      const [site] = await supplierRequest<Pick<Site,
        "pull_started_at" | "phase" | "linked_cursor" | "cursor_page" | "index_group" | "index_page">>(sitesTable, "GET", {
        ...where(job.domain), run_kind: "eq.monitor", state: "eq.queued", lease_until: "is.null",
        pull_started_at: job.pull_started_at ? "eq." + job.pull_started_at : "is.null",
        select: "pull_started_at,phase,linked_cursor,cursor_page,index_group,index_page",
      });
      if (!site) return;
      const message: MonitorContinuation = { domain: job.domain, startedAt: site.pull_started_at };
      const key = createHash("sha256").update(JSON.stringify([shopDomain(), message, site.phase, site.linked_cursor,
        site.cursor_page, site.index_group, site.index_page])).digest("hex");
      const { send } = await import("@vercel/queue");
      await send(monitorContinuationTopic, message, { idempotencyKey: key, retentionSeconds: 3600 });
    } catch (error) {
      // The existing scheduled wake can claim the saved checkpoint if publishing fails.
      console.error("Could not enqueue supplier monitor continuation", job.domain, message(error));
    }
  }));
}
export async function startQueuedSupplierScan(domain: string, startedAt: string | null) {
  await enqueueMonitorContinuations(await processScanBatches([{ domain, run_kind: "monitor", pull_started_at: startedAt }]));
}
// Each page is a durable checkpoint. Another server can resume an expired lease.
export async function processCatalogJobs() {
  const due = await supplierRequest<CatalogJob>(sitesTable, "GET", {
    ...shopFilter(),
    select: "domain,run_kind,pull_started_at",
    removed_at: "is.null",
    state: "in.(queued,running)",
    or: `(lease_until.is.null,lease_until.lt.${new Date().toISOString()})`,
    order: "domain",
  });
  await processNextImport();
  await enqueueMonitorContinuations(await processScanBatches(due));
}
let active: Promise<void> | undefined;
export function wakeCatalogWorker() {
  active ??= processCatalogJobs().finally(() => {
    active = undefined;
  });
  return active;
}
