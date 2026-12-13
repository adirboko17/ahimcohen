"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { phOf, type Product } from "@/lib/catalog";
import { useCatalog } from "@/lib/catalog-context";
import type { HomeKit } from "@/lib/home-sections";
import { fmt, priceFor } from "@/lib/pricing";
import { changeQuantityUnitColor, quantitySelection, type QuantityUnit } from "@/lib/quantity-selection";
import { productSizeOptions } from "@/lib/sizes";
import { useScrollLock, useStore } from "@/lib/store";
import type { PackUnit } from "@/lib/types";
import { IconCheck, IconFwd, IconPackages } from "./icons";
import { ProductBrand } from "./ProductBrand";
import { ProductImage } from "./ProductImage";
import { QuantityUnitPicker } from "./QuantityUnitPicker";

type Kit = HomeKit;

export function ProductBundles({ bundles, carousel = false }: { bundles: Kit[]; carousel?: boolean }) {
  const { product } = useCatalog();
  const { addMany } = useStore();
  const track = useRef<HTMLDivElement>(null);
  const trackId = useId();
  const [edges, setEdges] = useState({ previous: false, next: false });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = bundles.find(kit => kit.id === selectedId);
  const close = () => setSelectedId(null);
  useScrollLock(!!selected);

  useEffect(() => {
    const row = track.current;
    if (!row || !carousel) return;
    const measure = () => {
      const position = Math.abs(row.scrollLeft);
      const previous = position > 2;
      const next = position + row.clientWidth < row.scrollWidth - 2;
      setEdges(current => current.previous === previous && current.next === next ? current : { previous, next });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    row.addEventListener("scroll", measure, { passive: true });
    measure();
    return () => {
      observer.disconnect();
      row.removeEventListener("scroll", measure);
    };
  }, [carousel, bundles.length]);

  function move(direction: number) {
    const row = track.current;
    const card = row?.firstElementChild;
    if (!row || !card) return;
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
    const step = card.getBoundingClientRect().width + gap;
    row.scrollBy({
      left: direction * step,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }

  const trackContent = (
    <div id={trackId} ref={track} className={carousel ? "kit-carousel" : "kit-grid"}
      role={carousel ? "region" : undefined} aria-roledescription={carousel ? "קרוסלה" : undefined}
      aria-label={carousel ? "חבילות מוצרים" : undefined} tabIndex={carousel && (edges.previous || edges.next) ? 0 : undefined}>
      {bundles.map(kit => <BundleCard key={kit.id} kit={kit} compact={carousel} product={product} onSelect={() => setSelectedId(kit.id)} />)}
    </div>
  );
  const cartProductId = selected?.cartProductId;

  return <>
    {carousel ? <section className="wrap sec" aria-labelledby="home-product-bundles">
      <div className="sec-head">
        <h2 id="home-product-bundles" className="k sec-title">חבילות מוצרים</h2>
        <div className="kit-navigation">
          <Link href="/product-bundles" className="text-link">לכל חבילות המוצרים</Link>
          {(edges.previous || edges.next) && <div className="kit-arrows">
            <button type="button" aria-label="החבילה הקודמת" aria-controls={trackId} disabled={!edges.previous} onClick={() => move(1)}>→</button>
            <button type="button" aria-label="החבילה הבאה" aria-controls={trackId} disabled={!edges.next} onClick={() => move(-1)}>←</button>
          </div>}
        </div>
      </div>
      {trackContent}
    </section> : bundles.length > 0 ? trackContent : <div className="offers-empty">
      <span className="offers-empty-icon"><IconPackages /></span>
      <p>אין כרגע חבילות מוצרים זמינות.</p>
      <Link className="text-link" href="/offers">לכל המבצעים</Link>
    </div>}
    {selected?.kit && cartProductId && <KitOfferSheet key={selected.id} kit={selected} onClose={close}
      onAdd={units => { addMany([[cartProductId, 0, "", 1, units]], true); close(); }} />}
    {selected && !selected.kit && <KitSheet key={selected.id} kit={selected} onClose={close}
      onAdd={items => { addMany(items, true); close(); }} />}
  </>;
}

function BundleCard({ kit, compact, product, onSelect }: {
  kit: Kit; compact: boolean; product: (id: string) => Product | undefined; onSelect: () => void;
}) {
  const items = kit.items.flatMap(([id, quantity]) => {
    const item = product(id);
    return item ? [{ item, quantity }] : [];
  });
  const pack = kit.bundleProductId ? product(kit.bundleProductId) : undefined;
  const packImage = pack?.imgs?.[0];
  const regular = items.reduce((sum, { item, quantity }) => sum + item.price * quantity, 0);
  const total = pack?.price ?? kit.total ?? items.reduce((sum, { item, quantity }) => sum + priceFor(item, quantity), 0);
  const preview = items.slice(0, 3);
  const count = items.reduce((sum, { quantity }) => sum + quantity, 0);
  const details = preview.map(({ item, quantity }) => (quantity > 1 ? `${quantity} × ` : "") + item.name).join(" · ");
  const href = pack ? `/p/${encodeURIComponent(pack.id)}` : (kit.items[0] && !kit.kit && kit.total !== undefined)
    ? `/p/${encodeURIComponent(kit.items[0][0])}?bundle=${encodeURIComponent(kit.id)}` : undefined;
  const action = <>{pack ? "למארז" : "בחירת מידות"}{!compact && <IconFwd />}</>;

  return <article className="kit">
    <div className="kit-thumbs" data-single-image={!!packImage || undefined} data-preview-count={preview.length}>
      {packImage ? <div className="kit-th">
        <ProductImage src={packImage} alt="" sizes={compact ? "(max-width: 639px) 82vw, (max-width: 1023px) 50vw, 33vw" : "(max-width: 767px) 94vw, 60vw"} maxWidth={compact ? 640 : 960} />
      </div> : preview.map(({ item, quantity }) => <div key={item.id} className="kit-th">
        {item.imgs?.[0] ? <ProductImage src={item.imgs[0]} alt={compact ? "" : item.name}
          sizes={compact ? "(max-width: 639px) 40vw, 220px" : preview.length === 3 ? "(max-width: 767px) 31vw, 20vw" : "50vw"}
          maxWidth={compact ? 480 : 800} />
          : <span className="k kit-image-placeholder">{phOf(item)}</span>}
        {compact && quantity > 1 && <span className="qty-tag">×{quantity}</span>}
      </div>)}
    </div>
    <div className="kit-body">
      {compact ? <>
        <h3>{kit.name}</h3>
        <p className="muted">{details}{items.length > preview.length && ` · ועוד ${items.length - preview.length} מוצרים`}</p>
      </> : <>
        <div className="kit-count"><IconPackages />{count === 1 ? "פריט אחד בחבילה" : `${count} פריטים בחבילה`}</div>
        <h2 className="k">{kit.name}</h2>
        <ul className="kit-contents">
          {items.map(({ item, quantity }) => <li key={item.id}>
            <bdi dir="ltr">{quantity}×</bdi><span>{item.name}</span>
          </li>)}
        </ul>
      </>}
      <div className="kit-footer">
        <div className="kit-price">
          <strong><bdi>{fmt(total)}</bdi></strong>
          {regular > total && <s className="was"><bdi>{fmt(regular)}</bdi></s>}
          {regular > total && <span className="save-tag y">חיסכון <bdi>{fmt(regular - total)}</bdi></span>}
        </div>
        {href ? <Link className="btn kit-cta" href={href}>{action}</Link>
          : <button type="button" className="btn kit-cta" onClick={onSelect}>{action}</button>}
      </div>
    </div>
  </article>;
}

function firstUnit(product: Product): QuantityUnit {
  const color = Math.max(0, product.colors.indexOf(product.choices?.find((choice) => choice.available)?.color ?? ""));
  return changeQuantityUnitColor(product, { color, size: null }, color);
}

function KitOfferSheet({ kit, onClose, onAdd }: { kit: Kit; onClose: () => void; onAdd: (units: PackUnit[]) => void }) {
  const { product } = useCatalog();
  const items = kit.items.flatMap(([pid, qty]) => {
    const p = product(pid);
    return p ? [{ p, qty }] : [];
  });
  const [selections, setSelections] = useState<Record<string, QuantityUnit[]>>(() =>
    Object.fromEntries(items.map(({ p, qty }) => [p.id, Array.from({ length: qty }, () => firstUnit(p))])));
  const [showErrors, setShowErrors] = useState(false);
  const picks = items.map(({ p, qty }) => ({ p, qty, selection: quantitySelection(p, selections[p.id] ?? []) }));
  const regular = items.reduce((sum, { p, qty }) => sum + p.price * qty, 0);
  const total = kit.total ?? regular;
  const count = items.reduce((sum, { qty }) => sum + qty, 0);

  return (
    <>
      <div className="backdrop on" onClick={onClose} />
      <section className="sheet kit-offer-sheet" aria-label={kit.name}>
        <div className="sheet-h">
          <span style={{ fontSize: 18, fontWeight: 800 }}>{kit.name}</span>
          <button className="x" onClick={onClose} aria-label="סגירה">×</button>
        </div>
        <div className="sheet-b">
          {picks.map(({ p, qty, selection }) => (
            <div key={p.id} className="kit-offer-item">
              <div className="bundle-row" style={{ paddingInline: 0, gridTemplateColumns: "64px minmax(0,1fr)" }}>
                <div className="mini-ph" style={{ width: 64, height: 70 }}>
                  {p.imgs?.[0] ? <ProductImage src={p.imgs[0]} alt="" /> : <span className="k" style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "#bdbdb7" }}>{phOf(p)}</span>}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
                  <ProductBrand name={p.brand} inline />
                  <span style={{ fontSize: 15, fontWeight: 700 }}>{p.name}</span>
                  <span className="muted" style={{ fontSize: 13 }}>{qty > 1 ? `${qty} יחידות` : "יחידה אחת"}</span>
                </div>
              </div>
              <QuantityUnitPicker product={p} rows={selection.rows} showErrors={showErrors} onChange={(index, unit) => {
                setSelections((current) => ({ ...current, [p.id]: (current[p.id] ?? []).map((row, rowIndex) => rowIndex === index ? unit : row) }));
              }} />
            </div>
          ))}
          {showErrors && picks.some(({ selection }) => !selection.complete) && <span className="err">בחרו צבע ומידה זמינים לכל יחידה בחבילה</span>}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <span style={{ display: "flex", flexDirection: "column" }}>
              <span style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                <span style={{ fontSize: 24, fontWeight: 800 }}>{fmt(total)}</span>
                {regular > total && <s className="was">{fmt(regular)}</s>}
              </span>
              {regular > total && <span style={{ fontSize: 13, fontWeight: 700 }}>חיסכון {fmt(regular - total)}</span>}
            </span>
            <button
              className="btn"
              style={{ flex: 1, maxWidth: 280, height: 56, fontSize: 16 }}
              onClick={() => {
                if (picks.some(({ selection }) => !selection.complete)) {
                  setShowErrors(true);
                  return;
                }
                onAdd(picks.flatMap(({ selection }) => selection.quoteLines.flatMap((line) => line.variantId ? [{ variantId: line.variantId, quantity: line.qty }] : []))
                  .sort((a, b) => a.variantId.localeCompare(b.variantId)));
              }}
            >
              הוספת החבילה לסל ({count} פריטים)
            </button>
          </div>
        </div>
      </section>
    </>
  );
}

function KitSheet({ kit, onClose, onAdd }: {
  kit: Kit;
  onClose: () => void;
  onAdd: (list: [string, number, string, number][]) => void;
}) {
  const { product } = useCatalog();
  const fixedPrice = kit.total !== undefined;
  const [colors, setColors] = useState<Record<string, number>>({});
  const [excluded, setExcluded] = useState<Record<string, boolean>>({});
  const [sizesByProduct, setSizesByProduct] = useState<Record<string, string>>({});
  const [showErrors, setShowErrors] = useState(false);
  const view = useMemo(() => {
    let total = 0;
    let regular = 0;
    let count = 0;
    const rows = kit.items.map(([pid, qty]) => {
      const p = product(pid);
      if (!p) return null;
      const on = fixedPrice || !excluded[pid];
      const availableColor = p.choices?.find((choice) => choice.available)?.color;
      const color = colors[pid] ?? Math.max(0, p.colors.indexOf(availableColor ?? ""));
      const sizes = productSizeOptions(p, p.colors[color] || "").filter((option) => option.available);
      const size = sizes.find((option) => option.value === sizesByProduct[pid])?.value ?? (sizes.length === 1 ? sizes[0].value : "");
      const pr = kit.total ?? priceFor(p, qty);
      if (on) {
        total += pr;
        regular += qty * p.price;
        count += qty;
      }
      return { p, qty, on, sizes, size, color, pr };
    });
    return { rows: rows.filter((row): row is NonNullable<typeof row> => row !== null), total, regular, count };
  }, [kit, fixedPrice, product, colors, excluded, sizesByProduct]);

  return (
    <>
      <div className="backdrop on" onClick={onClose} />
      <section className="sheet" aria-label={kit.name}>
        <div className="sheet-h">
          <span style={{ fontSize: 18, fontWeight: 800 }}>{kit.name}</span>
          <button className="x" onClick={onClose} aria-label="סגירה">
            ×
          </button>
        </div>
        <div className="sheet-b">
          <div>
            {view.rows.map((r) => (
              <div key={r.p.id} className="bundle-row" style={{ paddingInline: 0, opacity: r.on ? 1 : 0.45, gridTemplateColumns: fixedPrice ? "64px minmax(0,1fr)" : "24px 64px minmax(0,1fr)" }}>
                {!fixedPrice && <button
                  className={`tick ${r.on ? "on" : ""}`}
                  aria-label="בחירה"
                  onClick={() => setExcluded(current => ({ ...current, [r.p.id]: !current[r.p.id] }))}
                >
                  {r.on && <IconCheck />}
                </button>}
                <div className="mini-ph" style={{ width: 64, height: 70 }}>
                  {r.p.imgs?.[0] ? <ProductImage src={r.p.imgs[0]} alt="" /> : <span className="k" style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "#bdbdb7" }}>{phOf(r.p)}</span>}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
                  <ProductBrand name={r.p.brand} inline />
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <span style={{ fontSize: 15, fontWeight: 700 }}>{r.p.name}</span>
                    <span style={{ fontSize: 15, fontWeight: 800 }}>{fmt(r.pr)}</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <span className="muted" style={{ fontSize: 13 }}>{r.qty > 1 ? `${r.qty} יחידות` : "יחידה אחת"}</span>
                    {r.p.colors.length > 1 && <select className="plain" aria-label={`צבע עבור ${r.p.name}`} value={r.color} onChange={(event) => {
                      setColors((current) => ({ ...current, [r.p.id]: Number(event.target.value) }));
                      setShowErrors(false);
                    }}>{r.p.colors.map((color, index) => <option key={color} value={index}>{color}</option>)}</select>}
                    {(r.sizes.length !== 1) && (
                      <select
                        className="plain"
                        aria-label={`מידה עבור ${r.p.name}`}
                        style={{ height: 36, minWidth: 88, boxShadow: `inset 0 0 0 1px ${showErrors && r.on && !r.size ? "#B3261E" : "#CFCFCA"}`, border: 0 }}
                        value={r.size}
                        onChange={(e) => {
                          setSizesByProduct({ ...sizesByProduct, [r.p.id]: e.target.value });
                          setShowErrors(false);
                        }}
                      >
                        <option value="">מידה</option>
                        {r.sizes.map((option) => (
                          <option key={option.label} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
          {showErrors && <span className="err">בחרו מידה לכל פריט מסומן בחבילה</span>}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <span style={{ display: "flex", flexDirection: "column" }}>
              <span style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                <span style={{ fontSize: 24, fontWeight: 800 }}>{fmt(view.total)}</span>
                {view.regular > view.total && <s className="was">{fmt(view.regular)}</s>}
              </span>
              {view.regular > view.total && <span style={{ fontSize: 13, fontWeight: 700 }}>חיסכון {fmt(view.regular - view.total)}</span>}
            </span>
            <button
              className="btn"
              style={{ flex: 1, maxWidth: 280, height: 56, fontSize: 16 }}
              onClick={() => {
                const sel = view.rows.filter((r) => r.on);
                if (sel.some((r) => !r.size)) {
                  setShowErrors(true);
                  return;
                }
                onAdd(sel.map((r) => [r.p.id, r.color, r.size, r.qty]));
              }}
            >
              הוספת {view.count} פריטים לסל
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
