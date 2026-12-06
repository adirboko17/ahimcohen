import { isAdmin } from "@/lib/admin/access";
import { adminRequestOrigin } from "@/lib/admin/request-origin";
import { getPreview, ignoreReview, markScanError, previews, resolveScanIssue, saveManualPrice, savePreview } from "@/lib/suppliers/storage";
import { readShopifyProduct, rescanShopify, shopifyReviewImages } from "@/lib/suppliers/shopify-source";
import { registerCloudWorker } from "@/lib/suppliers/cloud-worker";
import {
  discoverSite,
  getSite,
  queueMonitorScan,
  queuePull,
  removeSite,
  saveMappings,
  setPercent,
  startQueuedSupplierScan,
  wakeCatalogWorker,
} from "@/lib/suppliers/sites";
import { manualCollections } from "@/lib/suppliers/shopify";
import { pricedProduct, supplierCategoryReviewTag, SupplierProductUnavailable } from "@/lib/suppliers/catalog-model";
import { readCatalogBatch, readCatalogCount } from "@/lib/suppliers/catalog-batch";
import { normalizeDomain, sourceReader } from "@/lib/suppliers/public-source";
import { scanWooProduct, wooReviewImages } from "@/lib/suppliers/woocommerce";
import { excludeFromSupplierImport, queueImports, readPublicationProgress } from "@/lib/suppliers/import-queue";
import { readMonitorReport } from "@/lib/suppliers/monitor-report";
import { after } from "next/server";
import { importDraft } from "@/lib/suppliers/shopify";
import { catalogPublicationStates, previewSupplierChanges, refreshLinkedProduct, unpublishLinkedProduct } from "@/lib/suppliers/publication";
import { explainSupplierIssue } from "@/lib/suppliers/issue-reasons";
import { revalidateTag } from "next/cache";
import { approveSupplierCategory, createStorefrontCategory, resolveSupplierCategoryPaths } from "@/lib/suppliers/category-approval";
import { detectSupplierBrand } from "@/lib/suppliers/brand";
import { readSupplierDefaultBrand, saveSupplierDefaultBrand } from "@/lib/suppliers/brand-settings";
import { readLocatedCatalogBatch } from "@/lib/suppliers/located-catalog";
import { readSupplierProductCard } from "@/lib/suppliers/product-card";
import { supplierStorefrontCollections } from "@/lib/suppliers/storefront-collections";
import { assignSupplierCategories } from "@/lib/suppliers/category-assignment";

export const maxDuration = 300;

function storefrontCopy(form: FormData, fallback: { title: string; description: string[] }) {
  if (!form.has("title") && !form.has("description")) return { title: fallback.title, description: fallback.description };
  const title = String(form.get("title") ?? fallback.title).trim().replace(/\s+/g, " ");
  if (!title || title.length > 255) throw new Error("בדקו את שם המוצר.");
  const raw = form.has("description") ? String(form.get("description") ?? "") : fallback.description.join("\n");
  if (raw.length > 20000) throw new Error("התיאור ארוך מדי.");
  const description = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (description.some(line => line.length > 5000)) throw new Error("אחת משורות התיאור ארוכה מדי.");
  return { title, description };
}

function categoryItems(form: FormData) {
  const requested = new Map<string, string>();
  for (const item of form.getAll("item")) {
    const match = /^(\d+):([a-f0-9]{64})$/.exec(String(item));
    if (!match) throw new Error("בחירת המוצרים אינה תקינה. רעננו את הדוח ובחרו שוב.");
    requested.set(match[1], match[2]);
  }
  return requested;
}

async function createCategory(form: FormData) {
  const requested = categoryItems(form);
  const mode = form.get("mode") ?? "add";
  if (mode !== "add" && mode !== "replace") throw new Error("בחרו אופן שיוך תקין.");
  const site = requested.size ? await getSite(normalizeDomain(String(form.get("domain") ?? ""))) : null;
  const category = await createStorefrontCategory(form);
  if (!site) return { category, assigned: [], failed: [] };
  const options = await supplierStorefrontCollections();
  const existing = options.find(option => option.id === category.id);
  // The creation response already verified publication and placement. The collection list can lag.
  const created = { id: category.id, title: category.sub || category.parent, manual: true, published: true,
    paths: [...(existing?.paths ?? []), { parentId: category.parentId, parent: category.parent, sub: category.sub }] };
  const { assigned, failed } = await assignSupplierCategories(site, requested, category.id, mode,
    existing?.published && existing.paths.length ? options : [...options.filter(option => option.id !== category.id), created]);
  return {
    category, assigned: assigned.map(product => product.id), failed: failed.map(product => product.id),
    current: Object.fromEntries(assigned.map(product => [product.id, product.current])),
  };
}

export async function POST(request: Request) {
  if (!adminRequestOrigin(request) || !(await isAdmin()))
    return Response.json({ message: "נדרשת כניסה לניהול." }, { status: 403 });
  try {
    const form = await request.formData();
    const id = String(form.get("id") ?? "");
    const action = form.get("action");
    if (action === "create-category") {
      const result = await createCategory(form);
      revalidateTag(supplierCategoryReviewTag);
      return Response.json(result);
    }
    if (["pull","batch","monitor-import"].includes(String(action))) await registerCloudWorker();
    const rawDomain = String(form.get("domain") ?? "");
    if (action === "remove" && !rawDomain.trim())
      throw new Error("חסר דומיין להסרה.");
    if (action === "monitor-now" && !rawDomain.trim()) throw new Error("בחרו ספק לסריקה.");
    const domain = normalizeDomain(rawDomain || "redback.co.il");
    if (action === "publication-progress") {
      const raw = form.get("items");
      const ids: unknown = raw === null ? undefined : JSON.parse(String(raw));
      if (ids !== undefined && (!Array.isArray(ids) || ids.some(id => typeof id !== "string" || !/^\d+$/.test(id))))
        throw new Error("בקשת התקדמות הפרסום אינה תקינה.");
      return Response.json(await readPublicationProgress(domain, ids as string[] | undefined, form.get("active") === "true"));
    }
    if (action === "discover") {
      const savedDomain = await discoverSite(domain);
      return Response.json({ domain: savedDomain, message: "הקטגוריות מוכנות לבחירה." });
    }
    if (action === "remove") {
      await removeSite(domain);
      return Response.json({ message: "האתר הוסר מהרשימה." });
    }
    const site = await getSite(domain);
    if (action === "assign-categories" || action === "product-category") {
      const single = action === "product-category";
      const requested = single ? new Map([[id, String(form.get("revision") ?? "")]]) : categoryItems(form);
      const mode = form.get("mode") ?? (single ? "replace" : "add");
      if (!requested.size || (single && !/^\d+$/.test(id)) || (mode !== "add" && mode !== "replace"))
        throw new Error("בחרו מוצרים ואופן שיוך.");
      const result = await assignSupplierCategories(site, requested, String(form.get("collection") ?? ""), mode, await supplierStorefrontCollections());
      revalidateTag(supplierCategoryReviewTag);
      if (single && result.failed.length) throw new Error(result.failed[0].message);
      return Response.json(single ? { message: "השיוך נשמר למוצר." } : result);
    }
    if (action === "default-brand") {
      const name = await saveSupplierDefaultBrand(site.domain, String(form.get("brand") ?? ""));
      return Response.json({ message: name ? `מותג ברירת המחדל נשמר · ${name}` : "מותג ברירת המחדל הוסר." });
    }
    if (action === "approve-category") {
      const result = await approveSupplierCategory(site, form);
      revalidateTag(supplierCategoryReviewTag);
      return Response.json(result);
    }
    if (action === "monitor-report") {
      const kind = form.get("kind"), page = Number(form.get("page"));
      if ((kind !== "new" && kind !== "stock") || !Number.isSafeInteger(page) || page < 1 || page > 1000000)
        throw new Error("בקשת הדוח אינה תקינה.");
      const search = kind === "stock" ? String(form.get("search") ?? "").trim().slice(0, 150) : "";
      return Response.json(await readMonitorReport(site.domain, kind, page,
        kind === "new" ? await readSupplierDefaultBrand(site.domain) : undefined, search));
    }
    if (action === "monitor-import") {
      const { queued, skipped } = await queueImports(site, form.getAll("item").map(String),
        form.get("scope") === "all" ? "" : undefined, "publish", "pending");
      after(wakeCatalogWorker);
      return Response.json({ message: `${queued} מוצרים נוספו לתור הפרסום באתר.` +
        (skipped.length ? " נדרשת בדיקה: " + skipped.join(" · ") : "") });
    }
    if (action === "product-card") {
      return Response.json({ card: await readSupplierProductCard(site.domain, id) });
    }
    if (action === "catalog-batch" || action === "located-catalog-batch") {
      const page = Number(form.get("page"));
      if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) throw new Error("בקשת הקטלוג אינה תקינה.");
      if (action === "located-catalog-batch") return Response.json(await readLocatedCatalogBatch(site, String(form.get("category") || ""), page));
      return Response.json(await readCatalogBatch(site, String(form.get("category") || ""), page, form.get("status") === "imported", await readSupplierDefaultBrand(site.domain)));
    }
    if (action === "issue-details") {
      const ids = [...new Set(form.getAll("item").map(String))];
      if (ids.length > 50 || ids.some(id => !/^\d+$/.test(id))) throw new Error("בקשת פרטי המוצרים אינה תקינה.");
      const pending = new Map(site.issues.map(issue => [issue.id, issue]));
      const current = ids.filter(id => pending.has(id));
      const missingImages = current.filter(id => !pending.get(id)?.image);
      const lookup = site.platform === "shopify" ? shopifyReviewImages : wooReviewImages;
      const [images, rows] = await Promise.all([
        missingImages.length ? sourceReader(domain).then(read => lookup(read, domain, missingImages)).catch(() => null) : {},
        current.length ? previews(domain, { source_id: "in.(" + current.join(",") + ")" }) : [],
      ]);
      const linked = rows.flatMap(row => row.shopify_product_id ? [row.shopify_product_id] : []);
      const channels = new Map((await catalogPublicationStates(linked)).map(state => [state.id, state]));
      const byId = new Map(rows.map(row => [row.source_id, row]));
      const states = Object.fromEntries(current.map(id => {
        const row = byId.get(id);
        const channel = row?.shopify_product_id ? channels.get(row.shopify_product_id) : undefined;
        if (!row || row.review_state === "ignored") return [id, { state: "missing" }];
        if (!row.shopify_product_id) return [id, { state: "catalog" }];
        return [id, channel?.status === "ACTIVE" && channel.onSite
          ? { state: "live", siteUrl: "/p/" + encodeURIComponent(channel.handle) } : { state: "hidden" }];
      }));
      return Response.json({ images: images ?? {}, imagesFailed: images === null, states });
    }
    if (action === "monitor-now") {
      await registerCloudWorker();
      const startedAt = await queueMonitorScan(site);
      after(() => startQueuedSupplierScan(site.domain, startedAt));
      return Response.json({ message: "הסריקה הידנית נוספה לתור. ההתקדמות תופיע כאן כשתתחיל." }, { status: 202 });
    }
    if (action === "pull" || action === "map") {
      const entries: unknown = JSON.parse(String(form.get("mappings") || "{}"));
      if (!entries || typeof entries !== "object" || Array.isArray(entries)) throw new Error("מיפוי לא תקין.");
      const valid = new Set((await manualCollections()).map((c) => c.id));
      const mappings: Record<string, string[]> = {};
      for (const [cat, ids] of Object.entries(entries)) {
        if (!site.categories.some((c) => c.id === cat) || !Array.isArray(ids) || ids.some((id) => !valid.has(id)))
          throw new Error("אוסף או קטגוריה אינם תקינים.");
        mappings[cat] = [...new Set<string>(ids)];
      }
      if (action === "map") {
        await saveMappings(site, mappings);
        revalidateTag(supplierCategoryReviewTag);
        return Response.json({ message: "התאמות הקטגוריות נשמרו." });
      }
      await queuePull(site, form.get("all") === "true", form.getAll("category").map(String), mappings);
      after(wakeCatalogWorker);
      return Response.json({ message: "המשיכה החלה. אפשר לסגור את האדמין." });
    }
    if (action === "percent") {
      await setPercent(domain, Number(form.get("value")));
      return Response.json({ message: "כלל התמחור נשמר." });
    }
    if (action === "batch-count") {
      if (site.state === "queued" || site.state === "running") throw new Error("המתינו לסיום משיכת הקטלוג.");
      return Response.json({ count: await readCatalogCount(site, String(form.get("category") ?? "")) });
    }
    if (action === "batch") {
      if (form.get("scope") === "all" && (site.state === "queued" || site.state === "running"))
        throw new Error("המתינו לסיום משיכת הקטלוג.");
      const intent = form.get("intent") || "draft";
      if (intent !== "publish" && intent !== "draft") throw new Error("פעולה לא מוכרת.");
      const {queued, queuedIds, skipped} = await queueImports(site, form.getAll("item").map(String),
        form.get("scope")==="all"?String(form.get("category")||""):undefined, intent);
      after(wakeCatalogWorker);
      return Response.json({ ...(intent === "publish" ? { publicationIds: queuedIds } : {}), message: `${queued} מוצרים נוספו לתור ${intent === "publish" ? "הפרסום באתר" : "הייבוא כטיוטות"}.` +
        (skipped.length ? " דילוגים: " + skipped.join(" · ") : "") });
    }
    if (!/^\d+$/.test(id)) throw new Error("מזהה המוצר אינו תקין.");
    if (action === "exclude-import") {
      const revision = String(form.get("revision") ?? "");
      if (!/^[a-f0-9]{64}$/.test(revision)) throw new Error("נתוני המוצר התעדכנו. רעננו את הדוח ונסו שוב.");
      await excludeFromSupplierImport(domain, id, revision);
      revalidateTag(supplierCategoryReviewTag);
      return Response.json({ message: "המוצר הוסר מהייבוא." });
    }
    if (action === "ignore") {
      await ignoreReview(domain, id);
      revalidateTag(supplierCategoryReviewTag);
      return Response.json({message:"המוצר הוסר מרשימת ההצעות."});
    }
    const row = await getPreview(domain, id);
    if (action === "issue-preview") {
      const issue = site.issues.find(i => i.id === id);
      if (!issue) throw new Error("המוצר כבר לא ברשימת הבדיקה.");
      try {
        if (row?.shopify_product_id) return Response.json({ linked: await previewSupplierChanges(row) });
        const product = site.platform === "shopify"
          ? await readShopifyProduct(await sourceReader(domain), domain, id, site.currency!,
            site.pull_all ? [] : site.categories.filter(c => (issue.categories || row?.category_ids || []).includes(c.id)), site.categories)
          : await scanWooProduct(domain, id);
        return Response.json({ catalog: { total: product.variants.length, available: product.variants.filter(v => v.available).length } });
      } catch (error) {
        if (error instanceof SupplierProductUnavailable) return Response.json({ catalog: { total: 0, available: 0 } });
        const reason = explainSupplierIssue(error instanceof Error ? error.message : "");
        return Response.json({ blocked: { title: reason.title, detail: reason.detail, technical: reason.technical } });
      }
    }
    if (action === "issue-add" || action === "issue-remove") {
      const issue = site.issues.find(i => i.id === id);
      if (!issue || String(form.get("run") || "") !== (site.pull_started_at || "") ||
        site.state === "queued" || site.state === "running") throw new Error("הסריקה התעדכנה. פתחו את רשימת הבדיקה שוב בסיום המשיכה.");
      let snapshot = null;
      if (action === "issue-add") try {
        if (row?.shopify_product_id) {
          const {live} = await refreshLinkedProduct(row, false);
          if (live) revalidateTag("shop-catalog");
          snapshot = (await getPreview(domain,id))?.snapshot;
          if (!snapshot) throw new Error("לא נמצאה תצוגת המוצר המעודכנת.");
        } else if (site.platform === "shopify") {
          snapshot = await readShopifyProduct(await sourceReader(domain), domain, id, site.currency!,
            site.pull_all ? [] : site.categories.filter(c => (issue.categories || row?.category_ids || []).includes(c.id)), site.categories);
        } else {
          snapshot = await scanWooProduct(domain,id);
        }
      } catch (error) {
        if (error instanceof SupplierProductUnavailable && !row?.shopify_product_id) {
          if (!row) throw new Error("הספק לא מוכר את המוצר כרגע, ולכן אין מה להוסיף לקטלוג. אם אינכם צריכים אותו, לחצו „הסר מהרשימה”.");
          snapshot = { ...row.snapshot, variants: row.snapshot.variants.map(variant => ({ ...variant, available: false })) };
        } else {
          const reason = explainSupplierIssue(error instanceof Error ? error.message : "");
          throw new Error("הבדיקה עדיין לא עוברת · " + reason.title + ". " + (reason.kind === "other" ? reason.detail : reason.next));
        }
      }
      if (snapshot?.workerFamily && snapshot.id !== id) {
        await savePreview(snapshot);
        await resolveScanIssue(domain,id,site.pull_started_at,null);
      } else await resolveScanIssue(domain,id,site.pull_started_at,snapshot);
      revalidateTag(supplierCategoryReviewTag);
      return Response.json({message: !snapshot ? (row?.shopify_product_id
        ? "המוצר הוסר מהרשימה ומקטלוג הספק. הוא לא הורד מהאתר."
        : "המוצר הוסר מהרשימה ומקטלוג הספק.")
        : row?.shopify_product_id ? "הבדיקה עברה. המלאי והמחיר של המוצר חזרו להתעדכן אוטומטית."
        : "הבדיקה עברה והמוצר נוסף לקטלוג הספק. הוא עדיין לא מפורסם באתר."});
    }
    if (action === "scan" && !row?.shopify_product_id) {
      if (!row) throw new Error("המוצר טרם נמשך לקטלוג.");
      try {
        await savePreview(row.snapshot.platform === "shopify" ? await rescanShopify(row.snapshot) : await scanWooProduct(domain, id));
      } catch (e) {
        await markScanError(domain, id, e instanceof Error ? e.message : "סריקת המוצר נכשלה.");
        revalidateTag(supplierCategoryReviewTag);
        throw e;
      }
      revalidateTag(supplierCategoryReviewTag);
      return Response.json({ message: "הסריקה הושלמה." });
    }
    if (!row || row.revision !== form.get("revision")) throw new Error("נתוני הסריקה השתנו. רעננו את התצוגה.");
    if (action === "unpublish") {
      if (!row.shopify_product_id) throw new Error("המוצר טרם יובא ל־Shopify.");
      await unpublishLinkedProduct(row);
      revalidateTag("shop-catalog");
      return Response.json({ message: "המוצר הוסר מהאתר." });
    }
    if (action === "price") {
      const raw = String(form.get("value") ?? "").trim();
      const value = raw === "" ? null : Number(raw);
      if (value !== null && (!Number.isFinite(value) || value < 0)) throw new Error("מחיר ידני אינו תקין.");
      await saveManualPrice(row, value);
      return Response.json({ message: "המחיר נשמר." });
    }
    if (action === "publish" || action === "scan") {
      let product = row;
      if (action === "publish" && !product.shopify_product_id) {
        if (product.scan_error || site.issues.some(issue => issue.id === id)) throw new Error("יש להשלים את בדיקת הסריקה לפני הפרסום.");
        const brand = form.has("brand") ? String(form.get("brand")).trim().replace(/\s+/g, " ") :
          detectSupplierBrand(row.snapshot, await readSupplierDefaultBrand(site.domain)).name;
        if (brand.length > 150) throw new Error("שם המותג ארוך מדי.");
        const copy = storefrontCopy(form, row.snapshot);
        const snapshot = pricedProduct({ ...row.snapshot, ...copy, brand }, site.percent, row.manual_price);
        const paths = form.getAll("categoryPath");
        const resolved = paths.length ? await resolveSupplierCategoryPaths(paths) : [];
        const collections = [...new Set([...form.getAll("collection").map(String), ...resolved])];
        const imported = await importDraft(row, collections, snapshot, site.percent);
        const linked = await getPreview(domain, imported.sourceId ?? id);
        if (!linked || linked.shopify_product_id !== imported.id || linked.scan_error) {
          throw new Error("נשמר מוצר ב־Shopify. רעננו ובדקו את מצב הפרסום לפני ניסיון נוסף.");
        }
        product = linked;
      }
      const { live, pricesChanged } = await refreshLinkedProduct(product, action === "publish");
      revalidateTag(supplierCategoryReviewTag);
      if (live) revalidateTag("shop-catalog");
      if (action === "publish" && !live) throw new Error("פרסום המוצר באתר טרם אומת.");
      const message = live
        ? action === "publish"
          ? "המוצר פורסם באתר וזמינות הווריאציות אומתה."
          : pricesChanged ? "הזמינות נבדקה ומחירי הווריאציות עודכנו לפי מחיר הספק הרגיל." : "זמינות הווריאציות באתר עודכנה ואומתה."
        : "הסריקה הושלמה.";
      return Response.json({ message });
    }
    if (action !== "import") throw new Error("פעולה לא מזוהה.");
    const overrideBrand = form.has("brand") ? String(form.get("brand")).trim() :
      row.shopify_product_id ? row.snapshot.brand : detectSupplierBrand(row.snapshot, await readSupplierDefaultBrand(site.domain)).name;
    if (overrideBrand && overrideBrand.length > 150) throw new Error("שם המותג ארוך מדי.");
    const result = await importDraft(
      row,
      [...new Set(form.getAll("collection").map(String))],
      (row.shopify_product_id && row.draft_snapshot) ||
        pricedProduct({ ...row.snapshot, brand: overrideBrand }, site.percent, row.manual_price),
      site.percent,
    );
    revalidateTag(supplierCategoryReviewTag);
    return Response.json({
      message: `הטיוטה אומתה בשופיפיי · ${result.variants} וריאציות · ${result.images} תמונות`,
      url: result.url,
    });
  } catch (error) {
    return Response.json({ message: error instanceof Error ? error.message : "הפעולה נכשלה." }, { status: 422 });
  }
}
