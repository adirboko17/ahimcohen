"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { catalogPrice, supplierUrl } from "@/lib/suppliers/catalog-model";
import type { SupplierProductCard } from "@/lib/suppliers/product-card";
import { categoryIsPicked, supplierCategoryFields, toggleSupplierCategory } from "@/lib/suppliers/category-paths";
import { IconCheck, IconFwd, IconSearch } from "./icons";
import { SupplierIssueDecision } from "./SupplierIssueReview";

type Props = SupplierProductCard & {
  reviewHref?: string;
  embedded?: boolean;
  onUpdated?: () => void;
};

const localTime = new Intl.DateTimeFormat("he-IL", {
  timeZone: "Asia/Jerusalem", dateStyle: "short", timeStyle: "short",
});
const formatNumber = new Intl.NumberFormat("he-IL", { maximumFractionDigits: 2 });
function priceRange(prices: number[], currency: string) {
  if (!prices.length) return "";
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  return (low === high ? formatNumber.format(low) : `${formatNumber.format(low)}–${formatNumber.format(high)}`) +
    (currency === "ILS" ? " ₪" : " " + currency);
}

export function SupplierPreview({ id, row, brand, collections, selected, categoryGroups, linkedPaths, proposedCategory, shopifyUrl, siteUrl,
  canPublish, domain, finalPrices, scanError, issue, reviewHref, embedded, onUpdated }: Props) {
  const router = useRouter();
  const confirmPublish = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState("");
  const [refreshing, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{ message: string; ok: boolean }>();
  const [image, setImage] = useState("");
  const [editedBrand, setEditedBrand] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [title, setTitle] = useState(row.snapshot.title);
  const [description, setDescription] = useState(row.snapshot.description.join("\n"));
  const [search, setSearch] = useState("");
  const [editedCollections, setEditedCollections] = useState<{ initial: string; ids: string[] }>();
  const pending = !!busy || refreshing;
  const p = row.snapshot;
  const linked = !!shopifyUrl;
  const initial = JSON.stringify([row.revision, selected]);
  const ids = !linked && editedCollections?.initial === initial ? editedCollections.ids : selected;
  const picked = collections.filter(collection => ids.includes(collection.id));
  const options = categoryGroups.flatMap(group => group.options);
  const paths = linkedPaths ?? options.filter(option => categoryIsPicked(option, ids));
  const mapped = new Set(options.flatMap(option => option.ids));
  const otherCollections = collections.filter(collection => !mapped.has(collection.id));
  const withoutPath = linked ? picked.filter(collection => !collection.paths.length) : otherCollections.filter(collection => ids.includes(collection.id));
  const hasSelection = paths.length > 0 || withoutPath.length > 0;
  const showProposal = proposedCategory && !paths.some(path => path.parentId === proposedCategory.id && path.sub === proposedCategory.sub);
  const query = search.trim().toLowerCase();
  const visibleOptions = options.filter(option => (option.parent + " " + option.sub).toLowerCase().includes(query));
  const visibleCollections = otherCollections.filter(collection => collection.title.toLowerCase().includes(query));
  const currentBrand = (linked ? brand.name : editedBrand ?? brand.name);
  const cleanTitle = title.trim().replace(/\s+/g, " ");
  const brandWarning = !currentBrand.trim() ? "המותג לא זוהה. אפשר להזין את שם המותג לפני הפרסום." :
    !linked && brand.evidence === "category" && currentBrand.trim() === brand.name ? "הצעת מותג לפי קטגוריית הספק. כדאי לבדוק שהשם נכון לפני הפרסום." : "";
  const heroImage = p.images.includes(image) ? image : p.images[0];
  const sourcePrice = priceRange(p.variants.map(variant => catalogPrice(variant.price, variant.regular)), p.currency || "ILS");
  const storePrice = priceRange(Object.values(finalPrices), "ILS");
  const available = p.variants.filter(variant => variant.available).length;

  async function run(action: "scan" | "publish", form = new FormData()) {
    if (pending) return;
    setBusy(action);
    setFeedback(undefined);
    form.set("action", action);
    form.set("id", id);
    form.set("domain", domain);
    form.set("revision", row.revision);
    try {
      const response = await fetch("/admin/suppliers", { method: "POST", body: form });
      const data = await response.json();
      setFeedback({ ok: response.ok, message: data.message });
      if (response.ok) onUpdated?.();
      startTransition(() => router.refresh());
    } catch {
      setFeedback({ ok: false, message: "החיבור נקטע. רעננו ובדקו את מצב המוצר באתר." });
      startTransition(() => router.refresh());
    } finally {
      setBusy("");
    }
  }

  function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canPublish || scanError || !linked && (!hasSelection || !storePrice || !cleanTitle)) return;
    if (!linked) {
      if (embedded) setConfirming(true);
      else confirmPublish.current?.showModal();
      return;
    }
    void run("publish");
  }

  function publishUnlinked() {
    setConfirming(false);
    confirmPublish.current?.close();
    const form = new FormData();
    form.set("title", cleanTitle);
    form.set("description", description);
    form.set("brand", currentBrand);
    for (const [field, values] of Object.entries(supplierCategoryFields(categoryGroups, collections, ids))) {
      for (const value of values) form.append(field, value);
    }
    void run("publish", form);
  }

  return <article className="admin-panel supplier-preview">
    {issue && <SupplierIssueDecision id={id} domain={domain} issue={issue} linked={linked} live={!!siteUrl}
      reviewHref={reviewHref} onUpdated={onUpdated} />}
    <div className="supplier-product-overview">
      <div className="supplier-product-media">
        <div className="supplier-product-photo">
          {heroImage ? <img src={heroImage} alt={p.title} /> : <span>אין תמונת מוצר</span>}
        </div>
        {p.images.length > 1 && <div className="supplier-product-thumbs" aria-label="תמונות המוצר">
          {p.images.map((url, index) => <button key={url} type="button" aria-label={`תמונה ${index + 1}`}
            aria-pressed={heroImage === url} onClick={() => setImage(url)}>
            <img src={url} alt="" loading="lazy" />
          </button>)}
        </div>}
      </div>
      <div className="supplier-product-summary">
        <span className="supplier-product-state" data-live={!!siteUrl}>
          {siteUrl ? <><IconCheck size={15} /> פורסם באתר</> : linked ? "מוצר מקושר ב־Shopify" : "מוצר הספק"}
        </span>
        <h2><bdi>{linked ? p.title : cleanTitle || p.title}</bdi></h2>
        {p.category && <p className="supplier-product-source-category"><strong>קטגוריות הספק</strong> {p.category}</p>}
        <dl className="supplier-product-metrics">
          <div><dt>מחיר בחנות</dt><dd><bdi>{storePrice || "נדרש מחיר"}</bdi></dd></div>
          <div><dt>מחיר רגיל אצל הספק</dt><dd><bdi>{sourcePrice || "—"}</bdi></dd></div>
          <div><dt>וריאציות זמינות אצל הספק</dt><dd>{available} מתוך {p.variants.length}</dd></div>
        </dl>
        <small>סריקה אחרונה · {localTime.format(new Date(row.scanned_at))}</small>
        <div className="supplier-toolbar supplier-product-links">
          <button type="button" className="btn btn-line" disabled={pending} onClick={() => run("scan")}>
            {busy === "scan" ? "סורק…" : "סרוק עכשיו"}
          </button>
          <a href={p.url} target="_blank" rel="noreferrer">מוצר המקור ↗</a>
          {siteUrl && <a href={siteUrl} target="_blank" rel="noreferrer">למוצר באתר ↗</a>}
          {shopifyUrl && <a href={shopifyUrl} target="_blank" rel="noreferrer">למוצר ב־Shopify ↗</a>}
        </div>
      </div>
    </div>

    {scanError && <p className="supplier-product-warning" role="alert">נתוני הסריקה דורשים בדיקה · {scanError}</p>}

    <form className="supplier-product-form" onSubmit={publish} aria-busy={pending}>
      <div className="supplier-product-publishing">
        {!linked && <section className="supplier-product-card supplier-product-copy" aria-labelledby="supplier-copy-title">
          <h3 id="supplier-copy-title">שם ותיאור באתר</h3>
          <label className="field">שם המוצר
            <input name="title" value={title} maxLength={255} disabled={pending} dir="auto"
              onChange={event => setTitle(event.target.value)} />
          </label>
          <label className="field">תיאור
            <textarea name="description" value={description} rows={5} maxLength={20000} disabled={pending} dir="auto"
              onChange={event => setDescription(event.target.value)} />
          </label>
          {!cleanTitle && <p className="supplier-product-warning" role="status">יש להזין שם מוצר לפני הפרסום.</p>}
        </section>}
        <section className="supplier-product-card" aria-labelledby="supplier-brand-title">
          <h3 id="supplier-brand-title">מותג המוצר</h3>
          {linked ? <strong><bdi>{brand.name || "חסר מותג"}</bdi></strong> :
            <input id="supplier-product-brand" aria-labelledby="supplier-brand-title" name="brand" maxLength={150}
              value={currentBrand} disabled={pending} onChange={event => setEditedBrand(event.target.value)}
              placeholder="הזנת שם מותג" aria-describedby={brandWarning ? "supplier-brand-warning" : undefined} />}
          {brandWarning ? <p className="supplier-product-warning" id="supplier-brand-warning" role="status">
            {linked && !brand.name ? (siteUrl ? "למוצר אין מותג ב־Shopify. אפשר לעדכן אותו בכרטיס המוצר." : "חסר מותג במוצר המקושר ב־Shopify.") : brandWarning}
          </p> : !linked && editedBrand === null && <small>
            {brand.evidence === "title" ? "זוהה לפי שם המוצר" : brand.evidence === "supplier-default" ?
              "מותג ברירת המחדל של הספק" : "מופיע בנתוני הספק"}
          </small>}
        </section>

        <section className="supplier-product-card" aria-labelledby="supplier-placement-title">
          <h3 id="supplier-placement-title">{siteUrl ? "מיקום המוצר באתר" : "מיקום המוצר לאחר הפרסום"}</h3>
          {paths.length ? <ul className="supplier-product-paths">
            {paths.map(path => <li key={JSON.stringify([path.parentId, path.sub])}>
              <strong>{path.parent}</strong>
              {path.sub ? <><IconFwd /><span>{path.sub}</span></> : <small>קטגוריה ראשית</small>}
            </li>)}
          </ul> : !showProposal && <p className="supplier-product-warning">{picked.length
            ? "לאוספים שנבחרו אין מיקום בקטגוריות האתר."
            : "טרם נבחרה קטגוריה באתר."}</p>}
          {withoutPath.length > 0 && <ul className="supplier-product-unplaced">
            {withoutPath.map(collection => <li key={collection.id}><bdi>{collection.title}</bdi>
              <small>{collection.published ? "טרם חובר לקטגוריה באתר" : "האוסף טרם פורסם לערוץ האתר"}</small>
            </li>)}
          </ul>}
          {showProposal && <p className="supplier-product-warning">הצעת שיוך · {proposedCategory.parent} / {proposedCategory.sub}</p>}
          {(!paths.length || showProposal) && <Link href={supplierUrl(domain, "category-review")} prefetch={false}>לבדיקת קטגוריות</Link>}
          {!linked && <details className="supplier-product-collection-picker">
            <summary>{hasSelection ? "עריכת הקטגוריות והאוספים" : "בחירת קטגוריות ואוספים"}</summary>
            <label className="supplier-product-collection-search"><IconSearch size={16} />
              <input type="search" aria-label="חיפוש אוסף או קטגוריה" placeholder="חיפוש אוסף או קטגוריה"
                value={search} onChange={event => setSearch(event.target.value)} />
            </label>
            <div className="supplier-product-collection-options" role="group" aria-label="קטגוריות ואוספים לבחירה">
              {visibleOptions.map(option => <label key={option.key}>
                <input type="checkbox" checked={categoryIsPicked(option, ids)} disabled={pending}
                  onChange={() => setEditedCollections({ initial, ids: toggleSupplierCategory(option, ids) })} />
                <span>{[option.parent, option.sub].filter(Boolean).join(" / ")}</span>
              </label>)}
              {visibleCollections.map(collection => <label key={collection.id}>
                <input type="checkbox" checked={ids.includes(collection.id)} disabled={pending}
                  onChange={event => setEditedCollections({ initial, ids: event.target.checked
                    ? [...ids, collection.id] : ids.filter(id => id !== collection.id) })} />
                <span>{collection.title}
                  {collection.paths.length > 0 && <small>{collection.paths.map(path => [path.parent, path.sub].filter(Boolean).join(" / ")).join(" · ")}</small>}
                </span>
              </label>)}
              {!visibleOptions.length && !visibleCollections.length && <p>לא נמצאו קטגוריות או אוספים מתאימים.</p>}
            </div>
          </details>}
        </section>
      </div>

      {canPublish && <div className="supplier-product-submit">
        <div>
          <strong>{storePrice ? `מחיר באתר · ${storePrice}` : "נדרש מחיר בשקלים לפני הפרסום"}</strong>
          {!storePrice && <Link href={supplierUrl(domain, "catalog") + "#catalog-item-" + id}>להגדרת מחיר בקטלוג הספק</Link>}
        </div>
        <button type="submit" className="btn admin-primary" disabled={pending || !!scanError || !linked && (!hasSelection || !storePrice || !cleanTitle)}>
          {busy === "publish" ? "מפרסם ומאמת זמינות…" : "פרסם באתר"}
        </button>
      </div>}
      {confirming && <div className="supplier-product-confirm" role="group" aria-labelledby="supplier-card-publish-title">
        <h3 id="supplier-card-publish-title">פרסום באתר</h3>
        <p>המוצר יעלה למכירה עם השם, התיאור, המותג והקטגוריה שמופיעים כאן, לאחר אימות התמונות והזמינות.</p>
        <div className="supplier-batch-buttons">
          <button type="button" className="btn btn-line" onClick={() => setConfirming(false)}>ביטול</button>
          <button type="button" className="btn admin-primary" onClick={publishUnlinked}>אישור פרסום באתר</button>
        </div>
      </div>}
      {canPublish && !linked && !embedded && <dialog className="supplier-dialog supplier-publish-dialog" ref={confirmPublish}
        aria-labelledby="supplier-card-publish-title">
        <header><h2 id="supplier-card-publish-title">פרסום באתר</h2></header>
        <p>המוצר יעלה למכירה עם השם, התיאור, המותג והקטגוריה שמופיעים כאן, לאחר אימות התמונות והזמינות.</p>
        <div className="supplier-batch-buttons">
          <button type="button" className="btn btn-line" onClick={() => confirmPublish.current?.close()}>ביטול</button>
          <button type="button" className="btn admin-primary" onClick={publishUnlinked}>אישור פרסום באתר</button>
        </div>
      </dialog>}
      {feedback && <p className="admin-feedback" data-ok={feedback.ok} role={feedback.ok ? "status" : "alert"}>{feedback.message}</p>}
    </form>

    <details className="supplier-product-specs">
      <summary>מידות, צבעים ומלאי <span>{p.variants.length} וריאציות</span></summary>
      <div className="supplier-table">
        <table>
          <thead><tr><th>תמונה</th><th>וריאציה</th><th>מק״ט</th><th>מחיר מקור</th><th>מחיר בחנות</th><th>זמינות</th></tr></thead>
          <tbody>{p.variants.map(variant => <tr key={variant.id}>
            <td><img loading="lazy" src={variant.image} alt="" /></td>
            <td>{Object.values(variant.options).join(" · ")}</td>
            <td><bdi>{variant.sku}</bdi></td>
            <td><bdi>{priceRange([catalogPrice(variant.price, variant.regular)], p.currency || "ILS")}</bdi></td>
            <td><bdi>{finalPrices[variant.id] !== undefined ? priceRange([finalPrices[variant.id]], "ILS") : "נדרש מחיר"}</bdi></td>
            <td><span className="supplier-variant-stock" data-available={variant.available}>{variant.available ? "זמין" : "אזל"}</span></td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>

    {(linked && (p.description.length > 0 || !!p.attributes?.length) || !linked && !!p.attributes?.length) && <details className="supplier-product-specs">
      <summary>{linked ? "תיאור ומפרט" : "מפרט"}</summary>
      <div className="supplier-product-description">
        {linked && p.description.map((line, index) => <p key={index}>{line}</p>)}
        {p.attributes?.map(attribute => <p key={attribute.name}>
          <strong>{attribute.name}</strong> · {attribute.values.join(" · ")}
        </p>)}
      </div>
    </details>}
  </article>;
}
