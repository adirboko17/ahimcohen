"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useRouter } from "next/navigation";
import { sendAdminCommand } from "@/components/AdminControls";
import { OfferTile, rankFeaturedOffers } from "@/components/QuantityOffersView";
import { useCatalog } from "@/lib/catalog-context";
import { storefrontOffers, type OfferSettings } from "@/lib/storefront-offers";

type Drag = { id: string; pointerId: number; startX: number; startY: number; x: number; y: number; moved: boolean; frame?: number };

export function OffersPageArranger({ settings }: { settings: OfferSettings }) {
  const router = useRouter();
  const { products, product } = useCatalog();
  const offers = useMemo(() => {
    const { discounted, bundles } = storefrontOffers(products, product, settings);
    return [...discounted, ...bundles];
  }, [products, product, settings]);
  const byId = useMemo(() => new Map(offers.map(deal => [deal.product.id, deal])), [offers]);
  const base = useMemo(() => offers.map(deal => deal.product.id), [offers]);
  const [saved, setSaved] = useState(() => rankFeaturedOffers(base, settings.featuredOfferIds, id => id));
  const [order, setOrder] = useState(saved);
  const [dragging, setDragging] = useState("");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [announcement, setAnnouncement] = useState("");
  const drag = useRef<Drag | null>(null);
  const focusAfterMove = useRef<string>("");
  const dirty = order.some((id, index) => id !== saved[index]);

  useEffect(() => () => { if (drag.current?.frame) cancelAnimationFrame(drag.current.frame); }, []);
  useEffect(() => {
    if (!focusAfterMove.current) return;
    document.querySelector<HTMLButtonElement>(`[data-offer-id="${CSS.escape(focusAfterMove.current)}"] .offers-arrange-handle`)?.focus();
    focusAfterMove.current = "";
  }, [order]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function move(id: string, to: number) {
    setOrder(current => {
      const from = current.indexOf(id);
      if (from < 0 || from === to || to < 0 || to >= current.length) return current;
      const next = current.slice();
      next.splice(from, 1);
      next.splice(to, 0, id);
      return next;
    });
    setNotice(undefined);
  }

  function followPointer(gesture: Drag) {
    const target = document.elementFromPoint(gesture.x, gesture.y)?.closest<HTMLElement>("[data-offer-id]")?.dataset.offerId;
    if (!target || target === gesture.id) return;
    setOrder(current => {
      const to = current.indexOf(target);
      if (to < 0) return current;
      const next = current.filter(id => id !== gesture.id);
      next.splice(to, 0, gesture.id);
      return next;
    });
  }

  function scrollWhileDragging() {
    const gesture = drag.current;
    if (!gesture) return;
    const direction = gesture.y < 96 ? -1 : gesture.y > window.innerHeight - 96 ? 1 : 0;
    if (direction) {
      const previous = window.scrollY;
      window.scrollBy({ top: 14 * direction, behavior: "instant" });
      if (window.scrollY !== previous) followPointer(gesture);
    }
    gesture.frame = requestAnimationFrame(scrollWhileDragging);
  }

  function startDrag(event: PointerEvent<HTMLElement>, id: string) {
    if (pending || drag.current || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    drag.current = { id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function trackDrag(event: PointerEvent<HTMLElement>) {
    const gesture = drag.current;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    gesture.x = event.clientX;
    gesture.y = event.clientY;
    if (!gesture.moved) {
      if (Math.hypot(gesture.x - gesture.startX, gesture.y - gesture.startY) < 6) return;
      gesture.moved = true;
      setDragging(gesture.id);
      setNotice(undefined);
      gesture.frame = requestAnimationFrame(scrollWhileDragging);
    }
    followPointer(gesture);
  }

  function finishDrag(event: PointerEvent<HTMLElement>) {
    const gesture = drag.current;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    drag.current = null;
    if (gesture.frame) cancelAnimationFrame(gesture.frame);
    setDragging("");
    if (gesture.moved) setAnnouncement(`${byId.get(gesture.id)?.title ?? "המוצר"} הועבר למקום ${order.indexOf(gesture.id) + 1}.`);
  }

  async function save() {
    if (!dirty || pending) return;
    let last = order.length - 1;
    while (last >= 0 && order[last] === base[last]) last--;
    const data = new FormData();
    data.set("section", "offers");
    data.set("operation", "feature-order");
    order.slice(0, last + 1).forEach(id => data.append("productId", id));
    setPending(true);
    setNotice(undefined);
    try {
      const result = await sendAdminCommand(data);
      if (!result.ok) {
        setNotice({ text: result.message, error: true });
        return;
      }
      setSaved(order);
      setNotice({ text: "הסדר נשמר ויוצג בעמוד המבצעים באתר." });
      router.refresh();
    } catch {
      setNotice({ text: "שמירת הסדר נכשלה. נסו שוב.", error: true });
    } finally {
      setPending(false);
    }
  }

  const pointerHandlers = { onPointerMove: trackDrag, onPointerUp: finishDrag, onPointerCancel: finishDrag, onLostPointerCapture: finishDrag };
  return <section className="offers-arrange" data-category-sorting="true" aria-label="סידור עמוד המבצעים">
    <p className="admin-hint">כך נראה עמוד «המבצעים שלנו» באתר, בסדר שבו הלקוחות רואים אותו. גררו מוצר למיקום החדש, או השתמשו ב«לתחילת העמוד». הסדר חל על המיון «מומלצים», שהוא ברירת המחדל בעמוד. מוצר שייכנס למבצע בהמשך יופיע אחרי המוצרים שסידרתם.</p>
    <span className="admin-hero-order-announcement" role="status">{announcement}</span>
    {offers.length ? <div className="product-grid offers-arrange-grid">
      {order.map((id, index) => {
        const deal = byId.get(id);
        if (!deal) return null;
        return <div className="offers-arrange-card" key={id} data-offer-id={id} data-dragging={dragging === id || undefined}>
          <OfferTile deal={deal} priority={index < 4} />
          <div className="offers-arrange-cover" aria-hidden="true"
            onPointerDown={event => { if (event.pointerType === "mouse") startDrag(event, id); }} {...pointerHandlers} />
          <div className="offers-arrange-tools">
            <button type="button" className="offers-arrange-handle" disabled={pending}
              aria-label={`${deal.title}, מקום ${index + 1} מתוך ${order.length}. גררו או הזיזו עם החצים`}
              aria-keyshortcuts="ArrowUp ArrowDown Home"
              onPointerDown={event => startDrag(event, id)} {...pointerHandlers}
              onKeyDown={event => {
                const to = event.key === "Home" ? 0 : event.key === "ArrowUp" || event.key === "ArrowRight" ? index - 1
                  : event.key === "ArrowDown" || event.key === "ArrowLeft" ? index + 1 : -1;
                if (to < 0 || to >= order.length || drag.current) return;
                event.preventDefault();
                focusAfterMove.current = id;
                move(id, to);
                setAnnouncement(`${deal.title} הועבר למקום ${to + 1}.`);
              }}>
              <svg width="12" height="16" viewBox="0 0 15 18" fill="currentColor" aria-hidden="true">
                <circle cx="5" cy="4" r="1.4"/><circle cx="10" cy="4" r="1.4"/>
                <circle cx="5" cy="9" r="1.4"/><circle cx="10" cy="9" r="1.4"/>
                <circle cx="5" cy="14" r="1.4"/><circle cx="10" cy="14" r="1.4"/>
              </svg>{index + 1}
            </button>
            {index > 0 && <button type="button" disabled={pending} onClick={() => {
              move(id, 0);
              setAnnouncement(`${deal.title} הועבר לתחילת העמוד.`);
            }}>לתחילת העמוד</button>}
          </div>
        </div>;
      })}
    </div> : <p className="admin-panel admin-empty">כרגע אין מוצרים בעמוד המבצעים.</p>}
    {(dirty || notice) && <div className="category-sort-bar" aria-label="שמירת הסדר">
      <div className="category-sort-bar-copy">
        {notice ? <span data-error={notice.error || undefined} role={notice.error ? "alert" : "status"}>{notice.text}</span>
          : <span>יש שינויים בסדר שעוד לא נשמרו.</span>}
      </div>
      {dirty && <button type="button" className="btn btn-line" disabled={pending} onClick={() => { setOrder(saved); setNotice(undefined); }}>ביטול</button>}
      {dirty && <button type="button" className="btn" disabled={pending} onClick={save}>{pending ? "שומרים…" : "שמירת הסדר"}</button>}
    </div>}
  </section>;
}
