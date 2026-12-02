"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { SupplierProductCard } from "@/lib/suppliers/product-card";
import { IconCheck, IconFwd, IconSearch } from "./icons";

type Sub = { key: string; name: string; ids: string[] };
type Parent = { id: string; name: string; subs: Sub[] };

function categoryTree(card: SupplierProductCard) {
  const parents = new Map<string, Parent>();
  for (const collection of card.collections) for (const path of collection.paths) {
    const parent = parents.get(path.parentId) ?? { id: path.parentId, name: path.parent, subs: [] };
    parents.set(path.parentId, parent);
    const key = path.parentId + "/" + path.sub;
    const sub = parent.subs.find(item => item.key === key);
    if (sub) { if (!sub.ids.includes(collection.id)) sub.ids.push(collection.id); }
    else parent.subs.push({ key, name: path.sub, ids: [collection.id] });
  }
  for (const parent of parents.values()) parent.subs.sort((a, b) => !a.name ? -1 : !b.name ? 1 : a.name.localeCompare(b.name, "he"));
  return [...parents.values()].sort((a, b) => a.name.localeCompare(b.name, "he"));
}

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
        setPicked(data.card.selected);
        const tree = categoryTree(data.card);
        setActive(tree.find(parent => parent.subs.some(sub => sub.ids.some(item => data.card.selected.includes(item))))?.id ?? tree[0]?.id ?? "");
      })
      .catch(reason => live && setError(reason instanceof Error ? reason.message : "טעינת הקטגוריות נכשלה."));
    return () => { live = false; };
  }, [domain, id, loadKey]);

  const tree = useMemo(() => card ? categoryTree(card) : [], [card]);
  const query = search.trim().toLowerCase();
  const matches = query ? tree.flatMap(parent => parent.subs
    .filter(sub => (parent.name + " " + sub.name).toLowerCase().includes(query))
    .map(sub => ({ parent, sub }))) : [];
  const current = tree.find(parent => parent.id === active);
  const chosen = tree.flatMap(parent => parent.subs.filter(sub => sub.ids.every(item => picked.includes(item))).map(sub => ({ parent, sub })));
  const countIn = (parent: Parent) => parent.subs.filter(sub => sub.ids.every(item => picked.includes(item))).length;
  const hasPrice = !!card && Object.keys(card.finalPrices).length > 0;
  const blocker = !card ? "" : card.scanError ? "יש לסיים את בדיקת הסריקה של המוצר לפני הפרסום."
    : !card.canPublish ? "המוצר כבר מפורסם או שאינו ניתן לפרסום מכאן."
    : !hasPrice ? "למוצר אין עדיין מחיר בשקלים. יש להגדיר מחיר בקטלוג הספק."
    : !chosen.length ? "בחרו לפחות קטגוריה אחת." : "";

  function toggle(sub: Sub) {
    const on = sub.ids.every(item => picked.includes(item));
    setPicked(previous => on ? previous.filter(item => !sub.ids.includes(item)) : [...new Set([...previous, ...sub.ids])]);
  }

  function open() {
    setSearch("");
    setLoadKey(previous => previous + 1);
    dialog.current?.showModal();
  }

  async function publish() {
    if (blocker || publishing) return;
    setPublishing(true);
    setError("");
    try {
      const data = await supplierAction({ action: "publish", domain, id, revision: card!.row.revision, collection: picked });
      dialog.current?.close();
      onPublished(data.message);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "הפרסום נכשל.");
    } finally {
      setPublishing(false);
    }
  }

  const chip = (parent: Parent, sub: Sub, showParent = false) => {
    const on = sub.ids.every(item => picked.includes(item));
    return <button key={sub.key} type="button" className="category-picker-chip" aria-pressed={on} disabled={publishing}
      onClick={() => toggle(sub)}>
      {on && <IconCheck size={14} />}
      {showParent && <><span>{parent.name}</span><IconFwd /></>}
      <bdi>{sub.name || "כל " + parent.name}</bdi>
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
        <label className="category-picker-search"><IconSearch size={17} />
          <input type="search" placeholder="חיפוש קטגוריה או תת־קטגוריה" aria-label="חיפוש קטגוריה או תת־קטגוריה"
            value={search} onChange={event => setSearch(event.target.value)} />
        </label>

        {query ? <div className="category-picker-results" role="group" aria-label="תוצאות חיפוש">
          {matches.length ? matches.map(({ parent, sub }) => chip(parent, sub, true)) : <p>לא נמצאה קטגוריה מתאימה.</p>}
        </div> : tree.length ? <div className="category-picker-body">
          <nav className="category-picker-parents" aria-label="קטגוריות ראשיות">
            {tree.map(parent => <button key={parent.id} type="button" aria-current={parent.id === active}
              onClick={() => setActive(parent.id)}>
              <span>{parent.name}</span>
              {countIn(parent) > 0 && <b>{countIn(parent)}</b>}
            </button>)}
          </nav>
          <section className="category-picker-subs" aria-label={current ? "תתי־קטגוריות · " + current.name : undefined}>
            {current && <>
              <h3>{current.name}</h3>
              <p>בחרו תת־קטגוריה אחת או יותר. אפשר לבחור גם מקטגוריות אחרות.</p>
              <div className="category-picker-chips">{current.subs.map(sub => chip(current, sub))}</div>
            </>}
          </section>
        </div> : <p>אין עדיין קטגוריות באתר שמחוברות לאוספי Shopify.</p>}

        <footer className="category-picker-foot">
          <div className="category-picker-chosen" aria-live="polite">
            <strong>{chosen.length ? `נבחרו ${chosen.length}:` : "עוד לא נבחרה קטגוריה"}</strong>
            {chosen.map(({ parent, sub }) => <span key={sub.key}>
              {parent.name}{sub.name && <> <IconFwd /> {sub.name}</>}
              <button type="button" aria-label={"הסרה · " + [parent.name, sub.name].filter(Boolean).join(" / ")}
                disabled={publishing} onClick={() => toggle(sub)}>×</button>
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
