"use client";

import { ProductImage } from "./ProductImage";
import { ProductBrand } from "./ProductBrand";
import { PromotionBadge } from "./PromotionBadge";

import Form from "next/form";
import Link, { useLinkStatus } from "next/link";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { phOf, swatchColor, colorLabel } from "@/lib/catalog";
import { useCatalog, useCompleteCatalog } from "@/lib/catalog-context";
import { categoryProductImage } from "@/lib/category-filters";
import { fmt, shownPrice } from "@/lib/pricing";
import { searchCatalogProducts } from "@/lib/product-search";
import { productSizeOptions, sizeLabel } from "@/lib/sizes";
import { useScrollLock, useStore } from "@/lib/store";
import { IconBack, IconBag, IconCase, IconCheck, IconFwd, IconGrid, IconLock, IconPin, IconSearch, IconUser } from "./icons";
import { CartContents } from "./CartContents";
import { CartPriceUpdate } from "./CartPriceUpdate";
import { CartRewardsBar } from "./CartRewardsBar";
import { CartRewardSuggestions, useCartSuggestionSelection } from "./CartRewardSuggestions";
import { CheckoutButton } from "./CheckoutButton";
import { useStoreDialog } from "@/lib/use-store-dialog";
import { AccountLink } from "./AccountLink";

function MenuLinkLabel({ label, loading }: { label: string; loading: string }) {
  const { pending } = useLinkStatus();
  return <span aria-live="polite">{pending ? loading : label}</span>;
}

export function Overlays() {
  const [paying, setPaying] = useState(false);
  const suggestionSelection = useCartSuggestionSelection();
  const choosingSuggestion = suggestionSelection.pending.length > 0;
  const path = usePathname();
  const s = useStore();
  const previousPath = useRef(path);
  const { menuOpen, closeAll } = s;
  useEffect(() => {
    if (previousPath.current !== path && menuOpen) closeAll();
    previousPath.current = path;
  }, [path, menuOpen, closeAll]);
  const [searchPresent, setSearchPresent] = useState(false);
  const [drawerPresent, setDrawerPresent] = useState(false);
  const drawerOpen = s.cartOpen || s.menuOpen;
  useStoreDialog(s.searchOpen ? ".search-modal" : s.menuOpen ? ".drawer.menu" : s.cartOpen ? ".drawer.cart" : s.sheet === "quick" ? ".quick-sheet" : null);
  useEffect(() => {
    if (drawerOpen) {
      setDrawerPresent(true);
      return;
    }
    if (!window.matchMedia("(max-width: 767px) and (prefers-reduced-motion: no-preference)").matches) {
      setDrawerPresent(false);
      return;
    }
    // Match the drawer's exit transition; reopening cancels the release.
    const timer = window.setTimeout(() => setDrawerPresent(false), 450);
    return () => window.clearTimeout(timer);
  }, [drawerOpen]);
  const anotherOverlay = s.cartOpen || s.menuOpen || !!s.sheet;
  useEffect(() => {
    if (s.searchOpen) {
      setSearchPresent(true);
      return;
    }
    if (anotherOverlay || !window.matchMedia("(max-width: 767px) and (prefers-reduced-motion: no-preference)").matches) {
      setSearchPresent(false);
      return;
    }
    // Retain the panel for its exit animation; cancel on a rapid reopen.
    const timer = window.setTimeout(() => setSearchPresent(false), 220);
    return () => window.clearTimeout(timer);
  }, [s.searchOpen, anotherOverlay]);
  const searchLeaving = searchPresent && !s.searchOpen && !anotherOverlay;
  useScrollLock(drawerOpen || drawerPresent || (searchPresent && !anotherOverlay));
  const { categories, products, category, product } = useCatalog();
  const count = s.cart.reduce((a, l) => a + l.qty, 0);
  const math = s.pricing;
  const { quote, previousQuote, pending: pricingPending, error: pricingError } = s.cartQuote;
  const savings = (quote ?? previousQuote)?.savings ?? 0;
  const open = anotherOverlay || drawerPresent || s.searchOpen || searchLeaving;
  const buy = path.startsWith("/p/");
  const tabs = path === "/" || path.startsWith("/c/") || path.startsWith("/business") || path.startsWith("/account");

  return (
    <>
      <div className={`backdrop ${open ? "on" : ""}`} onClick={s.closeAll} />
      <aside className={`drawer cart ${s.cartOpen ? "on" : ""}`} role="dialog" aria-modal={s.cartOpen || undefined} tabIndex={-1} aria-label="סל הקניות" aria-hidden={!s.cartOpen} inert={!s.cartOpen}>
        <div className="drawer-h cart-header">
          <div className="cart-title">
            <h2>הסל שלך <span className="cart-item-count" aria-label={`${count} פריטים בסל`}>{count}</span></h2>
          </div>
          <button className="x" onClick={s.closeAll} aria-label="סגירה">
            ×
          </button>
        </div>
        {count > 0 && <CartRewardsBar />}
        <div className="drawer-body">
          {count === 0 && !s.cartRestored && <p className="muted" role="status" style={{ padding: 24, textAlign: "center" }}>טוענים את הסל…</p>}
          {count === 0 && s.cartRestored && !choosingSuggestion && (
            <div className="cart-empty">
              <span className="cart-empty-icon"><IconBag size={38} /></span>
              <h3 className="k">הסל עוד מחכה לך.</h3>
              <p>כל מה שצריך ליום העבודה הבא,<br />במקום אחד.</p>
              <Link href="/brands" className="btn btn-yellow" onClick={s.closeAll}>לכל המותגים <IconFwd /></Link>
              <button type="button" className="cart-edit-link" onClick={s.closeAll}>להמשיך להסתכל</button>
            </div>
          )}
          <CartContents disabled={paying} />
          {s.cartOpen && (count > 0 || choosingSuggestion) && <CartRewardSuggestions disabled={paying} {...suggestionSelection} />}
        </div>
        {count > 0 && (
          <div className="drawer-foot">
            {savings > 0 && (
              <div className="cart-savings-summary" aria-busy={pricingPending || undefined} data-updating={pricingPending || undefined}>
                <span><IconCheck /> החיסכון שלכם</span>
                <span dir="ltr">-{fmt(savings)}</span>
              </div>
            )}
            <div className="cart-total-summary">
              <span>סה״כ</span>
              <span aria-live="polite" aria-busy={pricingPending || undefined} data-estimated={pricingPending || undefined}>
                {pricingError ? "-" : fmt(math.total)}
              </span>
            </div>
            <div className="cart-shipping-note cart-price-note">
              <span>עלות המשלוח מחושבת בתשלום</span>
              <CartPriceUpdate pending={pricingPending} />
            </div>
            {choosingSuggestion && <span className="cart-shipping-note" role="status">בחרו אפשרות למוצרים שממתינים לבחירה או הסירו אותם כדי להמשיך לתשלום.</span>}
            <CheckoutButton onPendingChange={setPaying} disabled={choosingSuggestion} />
            <div className="cart-footer-links"><span><IconLock size={14} /> תשלום מאובטח</span></div>
          </div>
        )}
      </aside>

      <aside className={`drawer menu ${s.menuOpen ? "on" : ""}`} role="dialog" aria-modal={s.menuOpen || undefined} tabIndex={-1} aria-label="תפריט" aria-hidden={!s.menuOpen} inert={!s.menuOpen}>
        <div className="drawer-h menu-header">
          {!s.menuCat ? (
            <img src="/logo.avif" alt="Cohen Brothers" className="menu-logo" />
          ) : (
            <button className="menu-back" onClick={() => s.setMenuCat(null)}>
              <IconBack /> כל הקטגוריות
            </button>
          )}
          <button className="x" onClick={s.closeAll} aria-label="סגירה">
            ×
          </button>
        </div>
        <div className="drawer-body menu-body" key={s.menuCat || "root"}>
          {!s.menuCat ? (
            <>
              <div className="menu-intro">
                <span className="menu-eyebrow">COHEN BROTHERS / ביגוד וציוד לעבודה</span>
                <h2 className="k">מוכנים לעבודה.</h2>
                <span className="menu-intro-mark" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M18 6 6 18M6 7v11h11" /></svg></span>
              </div>
              <nav className="menu-categories" aria-label="קטגוריות מוצרים">
                <Link href="/offers" className="menu-link offers-nav-link" aria-current={path === "/offers" ? "page" : undefined}
                  onNavigate={path === "/offers" ? closeAll : undefined}>
                  <MenuLinkLabel label="מבצעים" loading="פותח את המבצעים…" /><IconFwd />
                </Link>
                <Link href="/product-bundles" className="menu-link menu-category" aria-current={path === "/product-bundles" ? "page" : undefined}
                  onNavigate={path === "/product-bundles" ? closeAll : undefined}>
                  <MenuLinkLabel label="חבילות מוצרים" loading="פותח את החבילות…" /><IconFwd />
                </Link>
                {categories.filter((c) => c.id !== "redback").map((c) => (
                  <button key={c.id} className="menu-link menu-category" onClick={() => s.setMenuCat(c.id)}>
                    <span>{c.name}</span>
                    <svg className="menu-arrow" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                      <path d="M20 12H4m7-7-7 7 7 7" />
                    </svg>
                  </button>
                ))}
              </nav>
              <nav className="menu-shortcuts" aria-label="קישורים נוספים">
                <Link href="/brands" className="menu-shortcut" aria-current={path === "/brands" || path.startsWith("/brands/") ? "page" : undefined} onClick={s.closeAll}>
                  <IconGrid /><span>מותגים</span><IconFwd />
                </Link>
                <Link href="/business" className="menu-shortcut" onClick={s.closeAll}>
                  <IconCase /><span>הזמנות לעסקים</span><IconFwd />
                </Link>
                <AccountLink className="menu-shortcut" onCurrentPage={s.closeAll}>
                  <IconUser /><span>אזור אישי</span><IconFwd />
                </AccountLink>
              </nav>
              <div className="menu-contact">
                <span><IconPin /><span>כאן בשבילכם<span>הפועלים 20, באר שבע</span></span></span>
                <a href="tel:08-6233803" dir="ltr">08-6233803</a>
              </div>
            </>
          ) : (
            <>
              <div className="menu-intro menu-sub-intro">
                <span className="menu-eyebrow">מוצאים בדיוק את מה שצריך</span>
                <h2 className="k">{category(s.menuCat || "")?.name}</h2>
              </div>
              <Link href={`/c/${s.menuCat}`} className="menu-link menu-view-all" onClick={s.closeAll}>
                כל המוצרים
                <IconFwd />
              </Link>
              <nav className="menu-categories" aria-label="תתי קטגוריות">
                {(category(s.menuCat || "")?.subs ?? []).map((name) => (
                  <Link key={name} href={`/c/${s.menuCat}?sub=${encodeURIComponent(name)}`} className="menu-link menu-subcategory" onClick={s.closeAll}>
                    <span>{name}</span><IconFwd />
                  </Link>
                ))}
              </nav>
            </>
          )}
        </div>
      </aside>

      <QuickSheet />
      {(s.searchOpen || searchLeaving) && <SearchModal closing={searchLeaving} onExited={() => setSearchPresent(false)} />}
      <div className={`toast ${s.toastOn ? "on" : ""} ${buy ? "buy" : ""} ${!tabs && !buy ? "" : ""}`} style={!tabs && !buy ? { bottom: 24 } : undefined} role="status">
        <i>
          <IconCheck />
        </i>
        {s.toast}
      </div>
    </>
  );
}

function QuickSheet() {
  const s = useStore();
  const { product, colorMappings } = useCatalog();
  if (s.sheet !== "quick") return null;
  const p = product(s.quickId);
  if (!p) return null;
  const sizes = productSizeOptions(p, p.colors[s.qColor] || "");
  const selectedLabel = s.qSize === null ? null : sizeLabel(s.qSize) || "מידה אחת";
  const selectedSize = sizes.find((option) => option.label === selectedLabel && option.available);
  const img = categoryProductImage(p, { colors: p.colors[s.qColor] ? [p.colors[s.qColor]] : [], sizes: selectedSize ? [selectedSize.value] : [], stock: false });
  return (
    <section className="sheet quick-sheet" role="dialog" aria-modal="true" tabIndex={-1} aria-label="הוספה מהירה">
      <div className="sheet-h">
        <span style={{ fontSize: 18, fontWeight: 800 }}>הוספה מהירה</span>
        <button className="x" onClick={s.closeAll} aria-label="סגירה">
          ×
        </button>
      </div>
      <div className="sheet-b">
        <div style={{ display: "grid", gridTemplateColumns: "80px 1fr", gap: 14, alignItems: "center" }}>
          <div className="line-ph">{img && <ProductImage sizes="160px" maxWidth={480} src={img} alt="" />}</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start" }}>
            <ProductBrand name={p.brand} inline />
            <span style={{ fontSize: 16, fontWeight: 700 }}>{p.name}</span>
            <span style={{ fontSize: 17, fontWeight: 800 }}>{fmt(shownPrice(p.price, p.was, p.offerPrice).price)}</span>
            {p.promotion && <PromotionBadge kind={p.promotion} detail={p.deal ? `${p.deal[0]} ב־${fmt(p.deal[1])}` : undefined} />}
          </div>
        </div>
        {p.colors.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <span style={{ fontSize: 15 }}>
              <b>צבע: </b>
              {colorLabel(p.colors[s.qColor] ?? "")}
            </span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              {p.colors.map((c, i) => (
                <button key={c} className={`color-dot lg ${i === s.qColor ? "on" : "off"}`} style={{ background: swatchColor(c, colorMappings) }} title={colorLabel(c)} aria-label={colorLabel(c)} aria-pressed={i === s.qColor} onClick={() => s.setQColor(i)} />
              ))}
            </div>
          </div>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <span style={{ fontSize: 15, fontWeight: 800 }}>מידה</span>
          <div className="size-grid">
            {sizes.map(({ label, available }) => (
              <button type="button" key={label} disabled={!available} aria-pressed={selectedSize?.label === label} title={!available ? "המידה אינה זמינה בצבע שנבחר" : undefined} className={`size ${selectedSize?.label === label ? "on" : ""}`} onClick={() => s.setQSize(label)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <Link href={`/p/${p.id}`} className="btn btn-line" style={{ height: 56, padding: "0 18px" }} onClick={s.closeAll}>
            לפרטי המוצר
          </Link>
          <button
            type="button"
            className="btn"
            disabled={!selectedSize}
            style={{ flex: 1, height: 56, fontSize: 16, background: selectedSize ? "#111" : "#8a8a86" }}
            onClick={() => {
              if (!selectedSize) return;
              s.addMany([[p.id, s.qColor, selectedSize.value, 1]], false);
            }}
          >
            {selectedSize ? "הוספה לסל" : "בחרו מידה"}
          </button>
        </div>
      </div>
    </section>
  );
}

const searchPreviewLimit = 5;

function SearchModal({ closing, onExited }: { closing: boolean; onExited: () => void }) {
  const s = useStore();
  const { products, category, ready } = useCompleteCatalog();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = ref.current;
    if (closing) {
      input?.blur();
      return;
    }
    const t = setTimeout(() => input?.focus({ preventScroll: true }), 30);
    return () => {
      clearTimeout(t);
      input?.blur();
    };
  }, [closing]);
  const query = useDeferredValue(s.query.trim());
  const results = useMemo(() => searchCatalogProducts(products, category, query), [products, category, query]);
  return (
    <div
      className={`search-modal${closing ? " is-closing" : ""}`}
      role="dialog"
      aria-modal={!closing || undefined}
      tabIndex={-1}
      aria-label="חיפוש"
      aria-hidden={closing || undefined}
      inert={closing || undefined}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && event.animationName === "searchClose") onExited();
      }}
    >
      <div className="search-mobile-header">
        <img src="/logo.avif" alt="Cohen Brothers" className="menu-logo" />
        <button type="button" className="x" onClick={s.closeAll} aria-label="סגירת החיפוש">×</button>
      </div>
      <div className="search-in">
        <div className="search-intro">
          <span className="menu-eyebrow">ביגוד וציוד לעבודה / חיפוש</span>
          <h2 className="k">מה מחפשים היום?</h2>
          <p>מוצר, מותג או מק״ט - מתחילים כאן.</p>
        </div>
        <Form action="/search" prefetch={false} className="search-line" role="search" onSubmit={(event) => {
          if (s.query.trim()) s.closeAll();
          else event.preventDefault();
        }}>
          <IconSearch size={26} />
          <input ref={ref} name="q" value={s.query} onChange={(e) => s.setQuery(e.target.value)} aria-label="מה מחפשים?" placeholder="חיפוש מוצר, מותג או מק״ט" autoComplete="off" enterKeyHint="search" />
          {s.query && <button type="button" className="search-clear" aria-label="ניקוי החיפוש" onClick={() => { s.setQuery(""); ref.current?.focus({ preventScroll: true }); }}>×</button>}
          <button type="button" className="x search-desktop-close" onClick={s.closeAll} aria-label="סגירה">
            ×
          </button>
        </Form>
        <div className="search-terms">
          <span className="search-terms-label">חיפושים נפוצים</span>
          {["נעלי עבודה", "S3", "טריקו", "פליז", "כובע"].map((t) => (
            <button key={t} className="term" aria-pressed={query.toLowerCase() === t.toLowerCase()} onClick={() => s.setQuery(t)}>
              {t}
            </button>
          ))}
        </div>
        {query && !ready && <div className="search-results-heading" role="status"><strong>מחפשים בקטלוג…</strong></div>}
        {query && ready && (
          <>
            <div className="search-results-heading" aria-live="polite">
              {results.length > searchPreviewLimit ? (
                <Link href={{ pathname: "/search", query: { q: query } }} prefetch={false} className="search-view-all" onNavigate={s.closeAll}>
                  <strong>נמצאו {results.length} מוצרים</strong>
                  <span>לכל התוצאות <IconFwd /></span>
                </Link>
              ) : <strong>{results.length === 1 ? "תוצאה אחת" : `${results.length} תוצאות`}</strong>}
            </div>
            <div className="search-results">
              {results.slice(0, searchPreviewLimit).map(({ product: x, color, size, image, sku }) => (
                <Link key={x.id} href={{ pathname: `/p/${x.id}`, query: { ...(color && {color}), ...(size && {size}) } }} className="search-hit" onClick={s.closeAll}>
                  <div className="line-ph search-hit-image">
                    {(image || x.imgs?.[0]) && <ProductImage sizes="160px" maxWidth={480} src={image || x.imgs?.[0]} alt="" />}
                  </div>
                  <div className="search-hit-copy">
                    <ProductBrand name={x.brand} inline />
                    <span className="search-hit-name">{x.name}</span>
                    {x.promotion && <PromotionBadge kind={x.promotion} />}
                    <span className="search-hit-meta">
                      {category(x.cat)?.name}
                      {color && " · " + color}
                      {(sku || x.sku) && " · " + (sku || x.sku)}
                    </span>
                  </div>
                  <span className="search-hit-price">{fmt(shownPrice(x.price, x.was, x.offerPrice).price)}</span>
                </Link>
              ))}
              {results.length === 0 && <div className="search-empty"><span className="search-empty-icon"><IconSearch size={28} /></span><strong>לא מצאנו התאמה הפעם</strong><p>נסו שם מוצר אחר, מק״ט או תקן כמו S3.</p></div>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
