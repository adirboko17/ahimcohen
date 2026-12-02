"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import type { SupplierProductCard } from "@/lib/suppliers/product-card";
import { IgnoreSuggestion } from "./SupplierCatalog";
import { SupplierPreview } from "./SupplierPreview";
import { SupplierCategoryPicker } from "./SupplierCategoryPicker";
import { IconPackages, IconSearch } from "./icons";
import { type MonitorReport } from "@/lib/suppliers/catalog-model";

type ReportView = { kind: MonitorReport["kind"]; page: number; search?: string };
type ReportResult = { view: ReportView; report?: MonitorReport; error?: string };
const reportDate = new Intl.DateTimeFormat("he-IL", {
  timeZone: "Asia/Jerusalem", dateStyle: "short", timeStyle: "short",
});
const availability = (available: boolean | null) => available === null ? "לא ידוע" : available ? "במלאי" : "אזל";
const optionLabels = new Map([["size", "מידה"], ["color", "צבע"], ["colour", "צבע"]]);

type StockItem = Extract<MonitorReport, { kind: "stock" }>["items"][number];

function StockReportCard({ item }: { item: StockItem }) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
  return <li className="stock-report-card">
    <div className="stock-report-product">
      <div className="stock-report-photo">
        {item.image && item.image !== failedImage ? <img src={item.image} alt="" loading="lazy" referrerPolicy="no-referrer"
          onError={() => setFailedImage(item.image)} /> : <IconPackages />}
      </div>
      <div className="stock-report-product-copy">
        <h3><Link href={"/p/" + encodeURIComponent(item.handle)} target="_blank" prefetch={false} rel="noreferrer">
          <bdi>{item.title}</bdi> <span aria-hidden="true">↗</span>
        </Link></h3>
        <time dateTime={item.applied_at}><bdi>{reportDate.format(new Date(item.applied_at))}</bdi></time>
      </div>
    </div>
    <ul className="stock-report-variants" aria-label={"שינויי מלאי · " + item.title}>
      {item.changes.map(change => <li key={change.variantId}>
        <div className="stock-report-options">
          {Object.keys(change.options).length ? Object.entries(change.options).map(([name, value]) =>
            <span key={name}><bdi>{optionLabels.get(name.trim().toLowerCase()) ?? name}</bdi> <strong><bdi>{value}</bdi></strong></span>
          ) : <span>מוצר ללא וריאציות</span>}
          {change.sku && <small className="stock-report-sku">מק״ט <bdi>{change.sku}</bdi></small>}
        </div>
        <div className="stock-report-field">
          <span className="stock-report-label">השינוי אצל הספק</span>
          <span className="stock-report-transition">
            <span><span className="sr-only">לפני העדכון: </span>{availability(change.before)}</span>
            <span aria-hidden="true">←</span>
            <strong><span className="sr-only">אחרי העדכון: </span>{availability(change.after)}</strong>
          </span>
        </div>
        <div className="stock-report-field">
          <span className="stock-report-label">באתר לאחר העדכון</span>
          <strong className="stock-report-status" data-available={change.siteAvailable}>{availability(change.siteAvailable)}</strong>
        </div>
      </li>)}
    </ul>
  </li>;
}

async function reportRequest(domain: string, action: string, fields: Record<string, string>, signal?: AbortSignal) {
  const body = new FormData();
  for (const [name, value] of Object.entries({ domain, action, ...fields })) body.set(name, value);
  const response = await fetch("/admin/suppliers", { method: "POST", body, signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || "הפעולה נכשלה.");
  return data;
}

export function SupplierMonitorReports({ domain, newCount, stockCount }: {
  domain: string; newCount: number; stockCount: number | null;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const productDialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const productHeadingId = useId();
  const [view, setView] = useState<ReportView | null>(null);
  const [result, setResult] = useState<ReportResult | null>(null);
  const [reload, setReload] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null);
  const [productId, setProductId] = useState<string | null>(null);
  const [product, setProduct] = useState<SupplierProductCard | null>(null);
  const [productError, setProductError] = useState("");
  const [productLoading, setProductLoading] = useState(false);
  const [productReload, setProductReload] = useState(0);
  const current = result?.view === view ? result : null;
  const report = current?.report;
  const stock = report?.kind === "stock" ? report : undefined;
  const search = view?.search?.trim() ?? "";
  const visibleStockCount = stock && !search ? stock.total : stockCount;

  useEffect(() => {
    if (!view) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load(openView: ReportView) {
      try {
        const data: MonitorReport = await reportRequest(domain, "monitor-report", {
          kind: openView.kind, page: String(openView.page),
          ...(openView.kind === "stock" && { search: openView.search?.trim() ?? "" }),
        }, controller.signal);
        if (controller.signal.aborted) return;
        if (!data.items.length && openView.page > 1) {
          setView({ ...openView, page: data.kind === "stock" ? 1 : openView.page - 1 });
          return;
        }
        setResult({ view: openView, report: data });
        if (data.kind === "new" ? data.total !== newCount : !openView.search?.trim() && data.total !== stockCount) router.refresh();
      } catch (error) {
        if (!controller.signal.aborted) setResult({
          view: openView, error: error instanceof Error ? error.message : "טעינת הדוח נכשלה.",
        });
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void load(openView), 6000);
      }
    }
    if (view.kind === "stock" && view.search) timer = setTimeout(() => void load(view), 250);
    else void load(view);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [domain, view, reload, newCount, stockCount, router]);

  useEffect(() => {
    if (!productId) return;
    const controller = new AbortController();
    setProductLoading(true);
    reportRequest(domain, "product-card", { id: productId }, controller.signal)
      .then((data: { card: SupplierProductCard }) => {
        if (!controller.signal.aborted) {
          setProduct(data.card);
          setProductError("");
        }
      })
      .catch(error => {
        if (!controller.signal.aborted) setProductError(error instanceof Error ? error.message : "טעינת פרטי המוצר נכשלה.");
      })
      .finally(() => { if (!controller.signal.aborted) setProductLoading(false); });
    return () => controller.abort();
  }, [domain, productId, productReload]);

  function open(kind: ReportView["kind"]) {
    setView({ kind, page: 1 });
    setNotice(null);
    dialog.current?.showModal();
  }

  function openProduct(id: string) {
    setProduct(null);
    setProductError("");
    setProductId(id);
    if (productDialog.current && !productDialog.current.open) productDialog.current.showModal();
  }

  async function queueImport(id?: string) {
    setSubmitting(true);
    setNotice(null);
    try {
      const result = await reportRequest(domain, "monitor-import", id ? { item: id } : { scope: "all" });
      setNotice({ text: result.message, ok: true });
      setReload(previous => previous + 1);
      router.refresh();
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "הפרסום נכשל.", ok: false });
    } finally {
      setSubmitting(false);
    }
  }

  return <>
    <div className="supplier-monitor-reports" aria-label="דוחות מעקב" role="group">
      <button type="button" className="btn btn-line" onClick={() => open("new")}>
        מוצרים חדשים <bdi>{newCount}</bdi>
      </button>
      {stockCount === null ? <small>דוח המלאי אינו זמין כרגע.</small> :
        <button type="button" className="btn btn-line" onClick={() => open("stock")}>
          מוצרים עם שינוי במלאי <bdi>{stockCount}</bdi>
        </button>}
    </div>
    <dialog className="supplier-dialog supplier-monitor-dialog" data-kind={view?.kind} ref={dialog} aria-labelledby={headingId} onClose={() => { setView(null); productDialog.current?.close(); }}>
      <header>
        {view?.kind === "stock" && <span className="stock-report-icon"><IconPackages /></span>}
        <div className="supplier-report-heading">
          <h2 id={headingId}>{view?.kind === "new" ? "מוצרים חדשים" : "שינויי מלאי אוטומטיים"}</h2>
          {view?.kind === "stock" && <div className="stock-report-meta">
            <bdi dir="ltr">{domain}</bdi>
            {visibleStockCount !== null && <span>{visibleStockCount === 1 ? "מוצר אחד" : visibleStockCount.toLocaleString("he-IL") + " מוצרים"}</span>}
            {stock?.scan_started_at && <span>{stock.scanning ? "סריקה נוכחית" : "סריקה אחרונה"}{" "}
              <time dateTime={stock.scan_started_at}><bdi>{reportDate.format(new Date(stock.scan_started_at))}</bdi></time>
            </span>}
          </div>}
        </div>
        <button type="button" className="btn btn-line" onClick={() => dialog.current?.close()}>סגור</button>
      </header>
      {view?.kind === "stock" && <div className="stock-report-search-bar">
        <label className="stock-report-search">
          <IconSearch size={18} />
          <input type="search" value={view.search ?? ""} maxLength={150} placeholder="חיפוש לפי שם מוצר או מק״ט"
            aria-label="חיפוש לפי שם מוצר או מק״ט" onChange={event => setView({ ...view, page: 1, search: event.target.value })} />
        </label>
        {search && stock && <small role="status">{stock.total === 1 ? "תוצאה אחת" : `${stock.total.toLocaleString("he-IL")} תוצאות`}</small>}
      </div>}
      {view?.kind === "new" && <p><bdi>{domain}</bdi></p>}
      {view?.kind === "new" && <div className="supplier-report-toolbar">
        <button type="button" className="btn admin-primary" disabled={submitting || report?.kind !== "new" || !report.total}
          onClick={() => void queueImport()}>פרסם את כולם באתר</button>
        {notice && <p className="admin-feedback" data-ok={notice.ok} role="status">{notice.text}</p>}
      </div>}
      {view && !current && <p role="status">טוען את הדוח…</p>}
      {current?.error && <p role="alert">{current.error}{" "}
        <button type="button" className="btn btn-line" onClick={() => setReload(previous => previous + 1)}>נסה שוב</button>
      </p>}
      {report?.kind === "new" && (report.items.length ? <ul className="supplier-report-list">
        {report.items.map(item => {
          const queued = item.task === "queued" || item.task === "running";
          return <li key={item.id} className="supplier-report-product">
            <div className="supplier-thumb">{item.image && <img src={item.image} alt="" loading="lazy" referrerPolicy="no-referrer" />}</div>
            <div className="supplier-report-product-copy">
              <strong><bdi>{item.title}</bdi></strong>
              {item.category && <small>{item.category}</small>}
              {item.brand && (item.brand.evidence === "missing" || item.brand.evidence === "category") && <small className="catalog-brand-alert">
                {item.brand.name ? "בדיקת מותג · " + item.brand.name : "חסר מותג"}
              </small>}
              {item.task === "failed" && <small>{item.error || "הייבוא נכשל."}</small>}
            </div>
            <div className="supplier-report-toolbar">
              <button type="button" className="btn btn-line" disabled={submitting || queued}
                onClick={() => void queueImport(item.id)} aria-label={(queued ? (item.intent === "draft" ? "בתור לייבוא · " : "בתור לפרסום · ") : "פרסם באתר · ") + item.title}>
                {queued ? (item.intent === "draft" ? "בתור לייבוא" : "בתור לפרסום") : "פרסם באתר"}
              </button>
              {!queued && <SupplierCategoryPicker domain={domain} id={item.id} title={item.title} image={item.image ?? undefined}
                disabled={submitting} onPublished={message => {
                  setNotice({ text: item.title + " · " + message, ok: true });
                  setReload(previous => previous + 1);
                  router.refresh();
                }} />}
              <button type="button" className="btn btn-line" onClick={() => openProduct(item.id)} aria-label={"פרטי המוצר · " + item.title}>פרטי המוצר</button>
              {!queued && <IgnoreSuggestion domain={domain} id={item.id} />}
            </div>
          </li>;
        })}
      </ul> : <p>אין כרגע מוצרים חדשים שממתינים לייבוא.</p>)}
      {stock && (stock.items.length ? <ul className="stock-report-list">
        {stock.items.map(item => <StockReportCard key={item.id} item={item} />)}
      </ul> : <p>{search ? "לא נמצאו מוצרים שמתאימים לחיפוש." : !stock.scan_started_at ? "טרם נרשמה סריקת מלאי."
        : stock.scanning ? "עד כה לא נמצאו שינויי מלאי בסריקה הנוכחית." : "לא נמצאו שינויי מלאי בסריקה האחרונה."}</p>)}
      {view && report && (view.page > 1 || report.more) && <nav className="supplier-report-toolbar" aria-label="עמודי הדוח">
        <button type="button" className="btn btn-line" disabled={view.page === 1}
          onClick={() => setView({ ...view, page: view.page - 1 })}>הקודם</button>
        <button type="button" className="btn btn-line" disabled={!report.more}
          onClick={() => setView({ ...view, page: view.page + 1 })}>הבא</button>
      </nav>}
    </dialog>
    <dialog className="supplier-dialog supplier-product-dialog" ref={productDialog} aria-labelledby={productHeadingId}
      onClose={() => { setProductId(null); setProduct(null); setProductError(""); }}>
      <header>
        <h2 id={productHeadingId}>פרטי המוצר</h2>
        <button type="button" className="btn btn-line" onClick={() => productDialog.current?.close()}>סגור</button>
      </header>
      {productLoading && !product && <p role="status">טוען את פרטי המוצר…</p>}
      {productLoading && product && <p role="status">מעדכן את הפרטים…</p>}
      {productError && <p role="alert">{productError}{" "}
        <button type="button" className="btn btn-line" onClick={() => setProductReload(previous => previous + 1)}>נסה שוב</button>
      </p>}
      {product && <SupplierPreview key={product.row.revision + product.row.scanned_at + (product.shopifyUrl ?? "") + product.selected.join(",")}
        {...product} embedded onUpdated={() => { setProductReload(previous => previous + 1); setReload(previous => previous + 1); }} />}
    </dialog>
  </>;
}
