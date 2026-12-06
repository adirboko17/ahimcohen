"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { SupplierProductCard } from "@/lib/suppliers/product-card";
import { categoryIsPicked, supplierCategoryFields, toggleSupplierCategory, type SupplierCategoryOption } from "@/lib/suppliers/category-paths";
import { IconCheck, IconFwd, IconSearch } from "./icons";

type Parent = SupplierProductCard["categoryGroups"][number];

async function supplierAction(fields: Record<string, string | string[]>) {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) for (const item of [value].flat()) body.append(name, item);
  const response = await fetch("/admin/suppliers", { method: "POST", body });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || "הפעולה נכשלה.");
  return data;
}

export function SupplierCategoryPicker({ domain, id, title, image, disabled, onPublished }: {
  domain: string; id: string; title: string; image?: string; disabled?: boolean; onPublished: (message: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [card, setCard] = useState<SupplierProductCard | null>(null);
  const [error, setError] = useState("");
  const [loadKey, setLoadKey] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [active, setActive] = useState("");
  const [search, setSearch] = useState("");
  const [publishing, setPublishing] = useState(false);

  useEffect(() => {
    if (!loadKey) return;
    let live = true;
    setCard(null);
    setError("");
    supplierAction({ action: "product-card", domain, id })
      .then((data: { card: SupplierProductCard }) => {
        if (!live) return;
        setCard(data.card);
        const tree = data.card.categoryGroups;
        const initial = data.card.linkedPaths?.map(path => JSON.stringify([path.parentId, path.sub])) ?? data.card.selected;
        setPicked(initial);
        setActive(tree.find(parent => parent.options.some(sub => categoryIsPicked(sub, initial)))?.parentId ?? tree[0]?.parentId ?? "");
      })
      .catch(reason => live && setError(reason instanceof Error ? reason.message : "טעינת הקטגוריות נכשלה."));
    return () => { live = false; };
  }, [domain, id, loadKey]);

  const tree = card?.categoryGroups ?? [];
  const query = search.trim().toLowerCase();
  const matches = query ? tree.flatMap(parent => parent.options
    .filter(sub => (parent.parent + " " + sub.sub).toLowerCase().includes(query))
    .map(sub => ({ parent, sub }))) : [];
  const current = tree.find(parent => parent.parentId === active);
  const chosen = tree.flatMap(parent => parent.options.filter(sub => categoryIsPicked(sub, picked)).map(sub => ({ parent, sub })));
  const countIn = (parent: Parent) => parent.options.filter(sub => categoryIsPicked(sub, picked)).length;
  const hasPrice = !!card && Object.keys(card.finalPrices).length > 0;
  const blocker = !card ? "" : card.scanError ? "יש לסיים את בדיקת הסריקה של המוצר לפני הפרסום."
    : !card.canPublish ? "המוצר כבר מפורסם או שאינו ניתן לפרסום מכאן."
    : !hasPrice ? "למוצר אין עדיין מחיר בשקלים. יש להגדיר מחיר בקטלוג הספק."
    : !card.shopifyUrl && !chosen.length ? "בחרו לפחות קטגוריה אחת." : "";

  function open() {
    setSearch("");
    setLoadKey(previous => previous + 1);
    dialog.current?.showModal();
  }

  async function publish() {
    if (!card || blocker || publishing) return;
    setPublishing(true);
    setError("");
    try {
      const fields = card.shopifyUrl ? {} : supplierCategoryFields(card.categoryGroups, card.collections, picked);
      const data = await supplierAction({ action: "publish", domain, id, revision: card.row.revision, ...fields });
      dialog.current?.close();
      onPublished(data.message);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "הפרסום נכשל.");
    } finally {
      setPublishing(false);
    }
  }

  const chip = (parent: Parent, sub: SupplierCategoryOption, showParent = false) => {
    const on = categoryIsPicked(sub, picked);
    return <button key={sub.key} type="button" className="category-picker-chip" aria-pressed={on} disabled={publishing}
      onClick={() => setPicked(previous => toggleSupplierCategory(sub, previous))}>
      {on && <IconCheck size={14} />}
      {showParent && <><span>{parent.parent}</span><IconFwd /></>}
      <bdi>{sub.sub || "כל " + parent.parent}</bdi>
    </button>;
  };

  return <>
    <button type="button" className="btn btn-line" disabled={disabled} onClick={open} aria-label={"בחירת קטגוריה ופרסום · " + title}>
      בחירת קטגוריה
    </button>
    <dialog ref={dialog} className="supplier-dialog category-picker" aria-labelledby={headingId}
      onClose={() => { setLoadKey(0); setCard(null); }}>
      <header className="category-picker-head">
        <div className="category-picker-product">
          {image && <img src={image} alt="" referrerPolicy="no-referrer" />}
          <div>
            <h2 id={headingId}>לאן המוצר ייכנס באתר?</h2>
            <bdi>{title}</bdi>
          </div>
        </div>
        <button type="button" className="btn btn-line" onClick={() => dialog.current?.close()}>סגור</button>
      </header>

      {!card && !error && <p role="status" className="category-picker-loading">טוען את הקטגוריות…</p>}
      {!card && error && <p role="alert">{error} <button type="button" className="btn btn-line" onClick={() => setLoadKey(n => n + 1)}>נסה שוב</button></p>}

      {card && <>
        {card.shopifyUrl ? <p>המוצר כבר מקושר ל־Shopify ויפורסם עם השיוך הקיים שלו.</p> : <>
        <label className="category-picker-search"><IconSearch size={17} />
          <input type="search" placeholder="חיפוש קטגוריה או תת־קטגוריה" aria-label="חיפוש קטגוריה או תת־קטגוריה"
            value={search} onChange={event => setSearch(event.target.value)} />
        </label>

        {query ? <div className="category-picker-results" role="group" aria-label="תוצאות חיפוש">
          {matches.length ? matches.map(({ parent, sub }) => chip(parent, sub, true)) : <p>לא נמצאה קטגוריה מתאימה.</p>}
        </div> : tree.length ? <div className="category-picker-body">
          <nav className="category-picker-parents" aria-label="קטגוריות ראשיות">
            {tree.map(parent => <button key={parent.parentId} type="button" aria-current={parent.parentId === active}
              onClick={() => setActive(parent.parentId)}>
              <span>{parent.parent}</span>
              {countIn(parent) > 0 && <b>{countIn(parent)}</b>}
            </button>)}
          </nav>
          <section className="category-picker-subs" aria-label={current ? "תתי־קטגוריות · " + current.parent : undefined}>
            {current && <>
              <h3>{current.parent}</h3>
              <p>בחרו תת־קטגוריה אחת או יותר. אפשר לבחור גם מקטגוריות אחרות.</p>
              <div className="category-picker-chips">{current.options.map(sub => chip(current, sub))}</div>
            </>}
          </section>
        </div> : <p>אין קטגוריות זמינות באתר.</p>}
        </>}

        <footer className="category-picker-foot">
          <div className="category-picker-chosen" aria-live="polite">
            <strong>{chosen.length ? `נבחרו ${chosen.length}:` : "עוד לא נבחרה קטגוריה"}</strong>
            {chosen.map(({ parent, sub }) => <span key={sub.key}>
              {parent.parent}{sub.sub && <> <IconFwd /> {sub.sub}</>}
              {!card.shopifyUrl && <button type="button" aria-label={"הסרה · " + [parent.parent, sub.sub].filter(Boolean).join(" / ")}
                disabled={publishing} onClick={() => setPicked(previous => toggleSupplierCategory(sub, previous))}>×</button>}
            </span>)}
          </div>
          {(blocker || error) && <p className="category-picker-note" role={error ? "alert" : "status"}>{error || blocker}</p>}
          <div className="category-picker-actions">
            <button type="button" className="btn btn-line" disabled={publishing} onClick={() => dialog.current?.close()}>ביטול</button>
            <button type="button" className="btn admin-primary" disabled={!!blocker || publishing} onClick={() => void publish()}>
              {publishing ? "מפרסם ומאמת זמינות…" : "פרסם באתר"}
            </button>
          </div>
        </footer>
      </>}
    </dialog>
  </>;
}
