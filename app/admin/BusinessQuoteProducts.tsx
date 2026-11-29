"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { AdminProductSummary, sendAdminCommand } from "@/components/AdminControls";
import { IconCheck, IconFwd, IconPlus, IconSearch, IconTrash } from "@/components/icons";
import type { AdminSaveResult } from "@/lib/admin/models";
import { businessProductOptions, businessProductSku, businessQuoteProductId, isBusinessQuoteProduct } from "@/lib/business-quotes";
import { useCatalog } from "@/lib/catalog-context";
import styles from "./BusinessQuoteProducts.module.css";

const pageSize = 5;

export function BusinessQuoteProducts({ productIds }: { productIds?: string[] }) {
  const { products } = useCatalog();
  const [saved, setSaved] = useState(() => productIds ?? [...new Set(businessProductOptions(products).map(({ product }) => businessQuoteProductId(product)))]);
  const [ids, setIds] = useState(saved);
  const [baseline, setBaseline] = useState(() => JSON.stringify(productIds ?? null));
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<AdminSaveResult>();
  const searchInput = useRef<HTMLInputElement>(null);
  const { candidates, byId } = useMemo(() => {
    const candidates = products.filter(isBusinessQuoteProduct).map(product => {
      const skus = new Set([product.sku, ...(product.choices?.map(choice => choice.sku) ?? [])]
        .flatMap(sku => sku?.trim() ? [sku.trim().toLowerCase()] : []));
      return {
        id: businessQuoteProductId(product), name: product.name, sku: businessProductSku(product), imgs: product.imgs,
        skus, terms: [product.name.toLowerCase(), ...skus].join(" "),
      };
    });
    return { candidates, byId: new Map(candidates.map(item => [item.id, item])) };
  }, [products]);
  const matching = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return candidates;
    const words = query.split(/\s+/);
    const exact = [];
    const partial = [];
    for (const item of candidates) {
      if (item.skus.has(query) || item.name.toLowerCase() === query) exact.push(item);
      else if (words.every(word => item.terms.includes(word))) partial.push(item);
    }
    return [...exact, ...partial];
  }, [candidates, search]);
  const chosen = new Set(ids);
  const hasMissing = ids.some(id => !byId.has(id));
  const dirty = ids.length !== saved.length || ids.some((id, index) => id !== saved[index]);

  function toggle(id: string) {
    setIds(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
    setResult(undefined);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || hasMissing || pending) return;
    setResult(undefined);
    setPending(true);
    const data = new FormData();
    const selection = JSON.stringify(ids);
    data.set("section", "business-products");
    data.set("productIds", selection);
    data.set("baseline", baseline);
    try {
      const outcome = await sendAdminCommand(data);
      setResult(outcome);
      if (outcome.ok) {
        setSaved(ids);
        setBaseline(selection);
      }
    } catch {
      setResult({ ok: false, message: "שמירת הרשימה נכשלה. נסו שוב." });
    } finally {
      setPending(false);
    }
  }

  return <form className={styles.manager} onSubmit={save}>
    <div className={styles.panels}>
      <section className={`admin-panel ${styles.panel}`} aria-labelledby="business-catalog-heading">
        <header className={styles.heading}><h2 id="business-catalog-heading">בחירה מהקטלוג</h2></header>
        <label className={styles.search}>
          <span aria-hidden="true"><IconSearch size={19} /></span>
          <input ref={searchInput} type="search" aria-label="חיפוש מוצר לפי שם או מק״ט" placeholder="חיפוש לפי שם או מק״ט"
            dir="auto" value={search} onChange={event => { setSearch(event.target.value); setLimit(pageSize); }}
            onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault(); }} />
        </label>
        {matching.length ? <ul className={styles.list}>
          {matching.slice(0, limit).map(item => <li className={styles.row} key={item.id}>
            <div className={styles.product}><AdminProductSummary item={item} /></div>
            <button className={styles.toggle} type="button" disabled={pending} aria-pressed={chosen.has(item.id)}
              aria-label={`בחירה בטופס של ${item.name}`} onClick={() => toggle(item.id)}>
              <span aria-hidden="true">{chosen.has(item.id) ? <IconCheck size={15} /> : <IconPlus size={15} />}</span>
              {chosen.has(item.id) ? "נבחר" : "הוספה"}
            </button>
          </li>)}
        </ul> : <p className={styles.empty} role="status">לא נמצאו מוצרים תואמים.</p>}
        {matching.length > limit && <button className={styles.more} type="button" onClick={() => setLimit(limit + pageSize)}>הצגת מוצרים נוספים</button>}
      </section>

      <section className={`admin-panel ${styles.panel} ${styles.selection}`} aria-labelledby="business-selection-heading">
        <header className={styles.heading}>
          <h2 id="business-selection-heading">מוצרים בטופס</h2>
          <span className={styles.count} aria-live="polite">{ids.length === 1 ? "מוצר אחד" : `${ids.length} מוצרים`}</span>
        </header>
        {ids.length ? <ul className={styles.list}>
          {ids.map(id => {
            const item = byId.get(id);
            const name = item?.name ?? id;
            return <li className={styles.row} key={id}>
              <div className={styles.product}>
                <AdminProductSummary item={item ?? { name: "מוצר שאינו זמין בקטלוג" }} />
              </div>
              <button className={styles.remove} type="button" disabled={pending} aria-label={`הסרת ${name}`}
                onClick={() => { toggle(id); searchInput.current?.focus(); }}>
                <span aria-hidden="true"><IconTrash /></span> הסרה
              </button>
            </li>;
          })}
        </ul> : <p className={styles.empty}>הרשימה ריקה. אפשר להוסיף מוצרים מהקטלוג.</p>}
        {hasMissing && <p className={styles.note}>לפני השמירה, הסירו מוצרים שאינם זמינים בקטלוג.</p>}
      </section>
    </div>

    <div className={`admin-panel ${styles.footer}`}>
      <div className={styles.actions}>
        <button className="btn admin-primary" type="submit" disabled={!dirty || hasMissing || pending}>
          <span aria-hidden="true"><IconCheck size={16} /></span>{pending ? "שומרים…" : "שמירת הרשימה"}
        </button>
        <a className="btn btn-line" href="/business" target="_blank" rel="noopener">
          לצפייה בטופס <span aria-hidden="true"><IconFwd /></span>
        </a>
      </div>
      {result ? <p className="admin-feedback" data-ok={result.ok} role={result.ok ? "status" : "alert"}>{result.message}</p>
        : dirty && <p className={styles.note} role="status">{ids.length ? "השינויים טרם נשמרו." : "שמירת רשימה ריקה תסיר את כל הפריטים מהטופס."}</p>}
    </div>
  </form>;
}
