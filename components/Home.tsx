"use client";

import { ProductImage } from "./ProductImage";
import { ProductBrand } from "./ProductBrand";
import { PromotionBadge } from "./PromotionBadge";
import { OfferOptions } from "./OfferOptions";
import { HeroDeals } from "./HeroDeals";
import { HeroPromotions } from "./HeroPromotions";
import { EmbroideryBanner } from "./EmbroideryBanner";
import { NewArrivalsStrip } from "./NewArrivalsStrip";
import { Under100Section } from "./Under100";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { FREE_SHIPPING, phOf, type Product } from "@/lib/catalog";
import { changeQuantityUnitColor, quantitySelection, type QuantityUnit } from "@/lib/quantity-selection";
import type { PackUnit } from "@/lib/types";
import { QuantityUnitPicker } from "./QuantityUnitPicker";
import { BrandGrid } from "./BrandGrid";
import { useCatalog } from "@/lib/catalog-context";
import type { AdminHero } from "@/lib/admin/models";
import { homeSections, type BudgetPick, type HomeKit } from "@/lib/home-sections";
import { fmt, priceFor } from "@/lib/pricing";
import { productSizeOptions } from "@/lib/sizes";
import { offerPercentage, type OfferSettings, type ProductPromotion } from "@/lib/storefront-offers";
import { useScrollLock, useStore } from "@/lib/store";
import { IconBag, IconCheck, IconLock, IconPhone, IconPin, IconTruck } from "./icons";
import { ProductTile } from "./ProductTile";

function BannerScene({ scene }: { scene: string }) {
  return (
    <div className="banner-scene">
      <picture>
        <source media="(max-width: 767px)" srcSet={`/images/hero/${scene}-mobile.webp?v=2`} />
        <img src={`/images/hero/${scene}.webp`} alt="" loading="lazy" decoding="async" />
      </picture>
    </div>
  );
}

function DealCard({ deal, duplicate = false }: { deal: ProductPromotion; duplicate?: boolean }) {
  const { product, title, href, price, regular, bundle } = deal;
  const percent = offerPercentage(deal);
  const fromPrice = !bundle && !deal.saleVariant && product.choices?.some((choice) => choice.price !== product.price);
  const image = deal.saleVariant?.image ?? product.imgs?.[0];
  const [failedImage, setFailedImage] = useState<string | null>(null);

  const photo = (
      <div className="deal-image">
        {image && failedImage !== image ? (
          <ProductImage src={image} sizes="(max-width: 767px) 42vw, 200px" maxWidth={640} alt="" loading="lazy" decoding="async" onError={() => setFailedImage(image)} />
        ) : (
          <span className="deal-image-fallback"><IconBag size={48} /><span>תמונת המוצר תעלה בקרוב</span></span>
        )}
        <span className="pt-badges"><PromotionBadge kind={product.promotion ?? (bundle ? "quantity" : "sale")}
          detail={!bundle && percent > 0 ? `${percent}% הנחה` : undefined} /></span>
        <ProductBrand name={product.brand} />
      </div>
  );
  if (deal.options?.length) {
    return <article className="deal-card" aria-hidden={duplicate || undefined}>
      <Link href={href} className="deal-photo-link" aria-label={title} tabIndex={-1}>{photo}</Link>
      <div className="deal-body">
        <h3 dir="auto">{title}</h3>
        <OfferOptions options={deal.options} compact duplicate={duplicate} />
      </div>
    </article>;
  }
  return (
    <Link href={href} className="deal-card" aria-hidden={duplicate || undefined} tabIndex={duplicate ? -1 : undefined}>
      {photo}
      <div className="deal-body">
        <h3 dir="auto">{title}</h3>
        <span className="deal-price-label">{fromPrice ? "מחיר מבצע החל מ־" : "מחיר מבצע"}</span>
        <div className="deal-prices">
          <strong><bdi>{fmt(price)}</bdi></strong>
          <span className="deal-before">במקום <s><bdi>{fmt(regular)}</bdi></s></span>
        </div>
        <span className="deal-saving">
          חיסכון של <bdi>{fmt(regular - price)}</bdi>
        </span>
        <span className="deal-cta">לפרטי המוצר <span aria-hidden="true">←</span></span>
      </div>
    </Link>
  );
}

function DealsMarquee() {
  const viewport = useRef<HTMLDivElement>(null);
  const firstItem = useRef<HTMLSpanElement>(null);
  const [repeatCount, setRepeatCount] = useState<number | null>(null);
  const itemCount = repeatCount ?? 8;

  useEffect(() => {
    const band = viewport.current;
    const item = firstItem.current;
    if (!band || !item) return;

    const fit = () => {
      const width = item.getBoundingClientRect().width;
      // Keep one extra item in view after shifting an entire item to the left.
      if (width > 0) setRepeatCount(Math.ceil(band.getBoundingClientRect().width / width) + 1);
    };
    const observer = new ResizeObserver(fit);
    observer.observe(band);
    observer.observe(item);
    fit();
    return () => observer.disconnect();
  }, []);

  return <div ref={viewport} className="deals-marquee" aria-hidden="true">
    <div className="deals-marquee-track" data-ready={repeatCount !== null} style={{ "--marquee-items": itemCount } as CSSProperties}>
      {Array.from({ length: itemCount }, (_, index) => (
        <span className="k deals-marquee-item" key={index} ref={index === 0 ? firstItem : undefined}>המבצעים שלנו <i>✦</i></span>
      ))}
    </div>
  </div>;
}

function DealsCarousel({ deals }: { deals: ProductPromotion[] }) {
  const track = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({ start: 0, count: 3 });
  const [reducedMotion, setReducedMotion] = useState(true);
  const playing = !reducedMotion;
  const looping = deals.length > range.count;

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotion = () => setReducedMotion(preference.matches);
    syncMotion();
    preference.addEventListener("change", syncMotion);
    return () => {
      preference.removeEventListener("change", syncMotion);
    };
  }, []);

  useEffect(() => {
    if (!playing || deals.length <= range.count) return;
    const timer = window.setInterval(() => {
      const row = track.current;
      const card = row?.firstElementChild;
      if (!row || !card) return;
      const step = card.getBoundingClientRect().width + (parseFloat(getComputedStyle(row).columnGap) || 0);
      row.scrollBy({ left: -step, behavior: "smooth" });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [playing, deals.length, range.count]);

  useEffect(() => {
    const row = track.current;
    if (!row) return;
    let settleTimer: ReturnType<typeof setTimeout>;
    // The second set continues the first. Once scrolling settles there, shift
    // to the identical position in the first set without a visible rewind.
    const normalize = () => {
      const card = row.firstElementChild;
      if (!card || !looping) return;
      const step = card.getBoundingClientRect().width + (parseFloat(getComputedStyle(row).columnGap) || 0);
      const cycle = step * deals.length;
      const position = Math.abs(row.scrollLeft);
      if (cycle > 0 && position >= cycle - 1) {
        row.scrollTo({ left: -Math.max(0, position - cycle), behavior: "instant" });
      }
    };
    const sync = () => {
      const card = row.firstElementChild;
      if (!card) return;
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      const step = card.getBoundingClientRect().width + gap;
      if (!step) return;
      const count = Math.max(1, Math.round((row.clientWidth + gap) / step));
      const start = Math.round(Math.abs(row.scrollLeft) / step) % deals.length;
      setRange((current) => current.start === start && current.count === count ? current : { start, count });
      clearTimeout(settleTimer);
      settleTimer = setTimeout(normalize, 150);
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(row);
    row.addEventListener("scroll", sync, { passive: true });
    return () => {
      observer.disconnect();
      clearTimeout(settleTimer);
      row.removeEventListener("scroll", sync);
    };
  }, [deals.length, looping]);

  const move = (direction: number) => {
    const row = track.current;
    const card = row?.firstElementChild;
    if (!row || !card) return;
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
    const step = card.getBoundingClientRect().width + gap;
    const distance = range.count * step;
    // Going backward across the start uses the matching copy first.
    if (direction > 0 && Math.abs(row.scrollLeft) < distance) {
      row.scrollTo({ left: row.scrollLeft - deals.length * step, behavior: "instant" });
    }
    row.scrollBy({ left: direction * distance, behavior: reducedMotion ? "instant" : "smooth" });
  };

  return (
    <section className="deals-band" aria-labelledby="deals-title" data-playing={playing}>
      <DealsMarquee />
      <div className="wrap">
        <h2 id="deals-title" className="deals-accessible-title">המבצעים שלנו</h2>
        <div id="home-deals" ref={track} className="deal-row" role="region" aria-roledescription="קרוסלה" aria-label="מוצרים במבצע" tabIndex={0}>
          {deals.map((deal) => <DealCard key={deal.href} deal={deal} />)}
          {looping && deals.map((deal) => <DealCard key={`loop-${deal.href}`} deal={deal} duplicate />)}
        </div>
        <div className="deals-navigation">
          <span aria-live={playing ? "off" : "polite"} aria-atomic="true">מבצע {range.start + 1} מתוך {deals.length}</span>
          <div className="deals-buttons">
            <button type="button" aria-label="המבצעים הקודמים" aria-controls="home-deals" disabled={!looping} onClick={() => move(1)}>→</button>
            <button type="button" className="deals-next" aria-label="מבצעים נוספים" aria-controls="home-deals" disabled={!looping} onClick={() => move(-1)}>מבצעים נוספים <span aria-hidden="true">←</span></button>
          </div>
        </div>
      </div>
    </section>
  );
}

type Kit = HomeKit;

export function Home({ heroPreview, promotions = [], bundles = [], offerSettings, showNewArrivals = false, budget = [] }: {
  budget?: BudgetPick[];
  heroPreview?: "wide" | "fade";
  promotions?: AdminHero[];
  bundles?: Kit[];
  offerSettings?: OfferSettings;
  showNewArrivals?: boolean;
} = {}) {
  const { addMany } = useStore();
  const catalog = useCatalog();
  const { products, categories, product } = catalog;
  const { deals, best, winterBannerProduct, winterLinks, kits } = useMemo(() => homeSections(catalog, offerSettings, bundles),
    [catalog, offerSettings, bundles]);
  const shop = categories[0];
  const footwear = categories.find((category) => category.id === "shoes");
  const winter = categories.find((category) => category.id === "winter");
  const [kitId, setKitId] = useState<string | null>(null);
  const [kOff, setKOff] = useState<Record<string, boolean>>({});
  const [kSize, setKSize] = useState<Record<string, string>>({});
  const [kErr, setKErr] = useState(false);
  const selectedKit = kits.find((kit) => kit.id === kitId);
  useScrollLock(!!selectedKit);
  return (
    <main>
      <section className="home-hero">
        {promotions.length ? <HeroPromotions promotions={promotions} /> : <div className="hero">
          <div className="hero-copy">
            <div className="hero-intro">
              <span className="kicker">
                <span className="sq" />
                ביגוד ומיגון לעבודה · באר שבע
              </span>
              <h1 className="k hero-title home-hero-title">
                <span>בגדי עבודה.</span>
                <span>נעלי בטיחות.</span>
                <span>מיתוג לעסקים.</span>
              </h1>
              <p className="lead">
                <span className="hero-lead-desktop">לקנייה של פריט אחד או להזמנה ממותגת לכל הצוות - מאותו קטלוג, באותם מחירים.</span>
                <span className="hero-lead-mobile">לפריט אחד או לכל הצוות - באותם מחירים.</span>
              </p>
            </div>
            <div className="hero-conversion">
              <div className="hero-actions">
                <Link href="/offers" className="btn btn-lg">
                  למבצעים שלנו
                </Link>
                <Link href="/business" className="btn btn-line btn-lg">
                  הצעת מחיר לעסק
                </Link>
              </div>
              <HeroDeals deals={deals} />
              <ul className="hero-services" aria-label="השירותים שלנו" role="list">
                <li>
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true" focusable="false">
                    <path d="m8 4-6 4 3 5 3-2v10h8V11l3 2 3-5-6-4a4 4 0 0 1-8 0Z" />
                    <path d="M10 13h4m-4 3h4" />
                  </svg>
                  <span>הדפסה ורקמה</span>
                </li>
                <li>
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true" focusable="false">
                    <circle cx="9" cy="7" r="3" />
                    <path d="M2 21v-2a7 7 0 0 1 14 0v2M16 4a3 3 0 0 1 0 6m2 4a6 6 0 0 1 4 5v2" />
                  </svg>
                  <span>הזמנות לצוותים</span>
                </li>
                <li>
                  <IconPin />
                  <span>איסוף מבאר שבע</span>
                </li>
              </ul>
            </div>
          </div>
          <div className={`hero-campaign${heroPreview ? " hero-campaign-wide" : ""}${heroPreview === "fade" ? " hero-campaign-fade" : ""}`}>
            <picture>
              <source
                media="(max-width: 767px)"
                srcSet="/images/hero/workwear-boot-800.webp?v=2 800w, /images/hero/workwear-boot-1200.webp?v=2 1200w"
                sizes="100vw"
                width={1200}
                height={1055}
              />
              <source
                media="(max-width: 1023px)"
                srcSet="/images/hero/workwear-boot-desktop-1024.webp 1024w, /images/hero/workwear-boot-desktop-1536.webp 1536w"
                sizes="100vw"
                width={1536}
                height={1023}
              />
            <img
              src="/images/hero/workwear-boot-desktop-1536.webp"
              srcSet="/images/hero/workwear-boot-desktop-1024.webp 1024w, /images/hero/workwear-boot-desktop-1536.webp 1536w"
              sizes="(max-width: 767px) 100vw, 50vw"
              width={1536}
              height={1023}
              alt="איש מקצוע בחולצת פולו כחולה, מכנסי עבודה אפורים ומגפי עבודה, על רקע בטון ופס צהוב"
              fetchPriority="high"
              decoding="async"
            />
            </picture>
          </div>
        </div>}
      </section>

      {showNewArrivals && <NewArrivalsStrip products={products} />}

      <section id="our-brands" className="wrap sec home-brands" aria-labelledby="brands-title">
        <div className="sec-head">
          <h2 id="brands-title" className="k sec-title">המותגים שלנו</h2>
          <Link href="/brands" className="text-link">לכל המותגים <span aria-hidden="true">←</span></Link>
        </div>
        <p className="brands-intro">בוחרים מותג ומגלים את כל המוצרים שלו.</p>
        <BrandGrid featured />
      </section>

      {footwear && (
        <section className="footwear-banner" aria-labelledby="footwear-title">
          <BannerScene scene="parkes-workshop" />
          <div className="footwear-banner-copy">
            <p className="footwear-category">{footwear.name}</p>
            <h2 id="footwear-title" className="k">יום עבודה מתחיל<br /> <em>בצעד הנכון.</em></h2>
            <Link href={`/c/${footwear.id}`} className="btn btn-yellow">
              לכל נעלי העבודה
            </Link>
          </div>
        </section>
      )}

      {deals.length > 0 && <DealsCarousel deals={deals} />}

      <section className="wrap sec">
        <div className="sec-head">
          <h2 className="k sec-title">הנמכרים ביותר</h2>
          <Link href={shop ? `/c/${shop.id}` : "/"} className="text-link">
            לכל המוצרים
          </Link>
        </div>
        <div className="product-grid home">
          {best.map((p) => (
            <ProductTile key={p.id} p={p} />
          ))}
        </div>
      </section>

      {winter && (
        <section className="winter-banner" aria-labelledby="winter-banner-title">
          <div className="winter-banner-hero">
            <BannerScene scene="north-face-winter-yard" />
            {winterBannerProduct && (
              <Link href={`/p/${encodeURIComponent(winterBannerProduct.id)}`} className="winter-banner-product-link"
                aria-label={`${winterBannerProduct.name} – The North Face`} />
            )}
            <div className="winter-banner-copy">
              <span className="kicker"><span className="sq" />{winter.name}</span>
              <h2 id="winter-banner-title" className="k">קר בחוץ.<br /><em>ממשיכים לעבוד.</em></h2>
              <Link href={`/c/${winter.id}`} className="btn btn-yellow">
                לכל ביגוד החורף
              </Link>
            </div>
          </div>
          {winterLinks.length > 0 && <div className="winter-banner-links">
            {winterLinks.map(({ name, image }) => (
              <Link key={name} href={`/c/${winter.id}?sub=${encodeURIComponent(name)}`}>
                {image && <ProductImage src={image} maxWidth={1280} sizes={`${Math.ceil(100 / winterLinks.length)}vw`} alt="" />}
                <span>{name}</span><span aria-hidden="true">←</span>
              </Link>
            ))}
          </div>}
        </section>
      )}

      <Under100Section picks={budget} />

      {kits.length > 0 && <section className="wrap sec">
        <div className="sec-head">
          <h2 className="k sec-title">ערכות עבודה</h2>
          <p className="muted" style={{ margin: 0, fontSize: 16, maxWidth: "38ch", lineHeight: 1.5 }}>
            בוחרים צבע ומידה ומוסיפים לסל.
          </p>
        </div>
        <div className="kit-grid">
          {kits.map((k) => {
            let calculatedTotal = 0;
            let regular = 0;
            k.items.forEach(([pid, q]) => {
              const item = product(pid);
              if (!item) return;
              calculatedTotal += priceFor(item, q);
              regular += q * item.price;
            });
            const packProduct = k.bundleProductId ? product(k.bundleProductId) : undefined;
            const total = packProduct?.price ?? k.total ?? calculatedTotal;
            return (
              <div key={k.id} className="kit" data-priced={!k.kit && (!!packProduct || k.total !== undefined) || undefined}>
                <div className="kit-thumbs" style={k.kit ? { gridTemplateColumns: `repeat(${Math.min(k.items.length, 3)}, minmax(0, 1fr))` } : undefined}>
                  {k.items.map(([pid, q]) => {
                    const p = product(pid);
                    if (!p) return null;
                    const img = packProduct?.imgs?.[0] ?? p.imgs?.[0];
                    return (
                      <div key={pid} className="kit-th">
                        {img ? <ProductImage src={img} alt="" /> : <span className="k" style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 34, color: "#cfcfca" }}>{phOf(p)}</span>}
                        <span className="qty-tag">×{q}</span>
                        <ProductBrand name={p.brand} />
                      </div>
                    );
                  })}
                </div>
                <div className="kit-body">
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <span style={{ fontSize: 24, fontWeight: 800 }}>{k.name}</span>
                    <span className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>
                      {k.items.map(([pid, q]) => (q > 1 ? `${q} × ` : "") + (product(pid)?.name || "")).join(" · ")}
                    </span>
                  </div>
                  <div style={{ marginTop: "auto", display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                    <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                      <span style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                        <span style={{ fontSize: 26, fontWeight: 800 }}>{fmt(total)}</span>
                        {regular > total && <s className="was" style={{ fontSize: 15 }}>{fmt(regular)}</s>}
                      </span>
                      {regular > total && <span className="save-tag y">חיסכון {fmt(regular - total)}</span>}
                    </span>
                    {!k.kit && (packProduct || k.total !== undefined) ? <Link className="btn" style={{ height: 50, padding: "0 20px", fontSize: 15 }}
                      href={packProduct ? `/p/${encodeURIComponent(packProduct.id)}` : `/p/${encodeURIComponent(k.items[0][0])}?bundle=${encodeURIComponent(k.id)}`}>
                      {packProduct ? "למארז" : "בחירת מידות"}
                    </Link> : <button
                      className="btn"
                      style={{ height: 50, padding: "0 20px", fontSize: 15 }}
                      onClick={() => {
                        setKitId(k.id);
                        setKOff({});
                        setKSize({});
                        setKErr(false);
                      }}
                    >
                      בחירת מידות
                    </button>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>}

      <section className="wrap sec b2b-section">
        <div className="b2b-banner">
          <div className="b2b-copy">
            <span className="kicker">
              <span className="sq" />
              לעסקים וארגונים
            </span>
            <h2 className="k b2b-title">
              הלוגו שלכם.
              <br />
              על כל הצוות.
            </h2>
            <p style={{ fontSize: 17, lineHeight: 1.6, color: "#cfcfca", margin: 0, maxWidth: "44ch" }}>
              שירותי מיתוג הכוללים הדפסה ורקמה בהתאמה אישית - על חולצות, פליזים, מעילים וכובעים, בכל כמות ובשילוב מידות.
            </p>
            <div className="steps3">
              {[
                ["01", "בוחרים פריטים"],
                ["02", "מצרפים לוגו ומידות"],
                ["03", "מקבלים הצעת מחיר"],
              ].map(([n, t]) => (
                <div key={n} className="step-cell">
                  <span className="k step-num">{n}</span>
                  <span style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.35 }}>{t}</span>
                </div>
              ))}
            </div>
            <Link href="/business" className="btn btn-yellow btn-lg" style={{ alignSelf: "flex-start", padding: "0 30px" }}>
              לבקשת הצעת מחיר
            </Link>
          </div>
          <EmbroideryBanner />
        </div>
      </section>



      <section className="wrap" style={{ paddingTop: "clamp(56px, 7vw, 96px)" }}>
        <div className="trust">
          <div className="trust-item">
            <span className="trust-ico">
              <IconTruck />
            </span>
            <span>
              <b className="trust-title">משלוח עד הבית</b>
              <span className="muted trust-detail">חינם בהזמנות מעל {fmt(FREE_SHIPPING)}</span>
            </span>
          </div>
          <div className="trust-item">
            <span className="trust-ico">
              <IconPin />
            </span>
            <span>
              <b className="trust-title">סניף בבאר שבע</b>
              <span className="muted trust-detail">הפועלים 20 - מוזמנים למדוד</span>
            </span>
          </div>
          <div className="trust-item">
            <span className="trust-ico">
              <IconLock />
            </span>
            <span>
              <b className="trust-title">תשלום מאובטח</b>
              <span className="muted trust-detail">כל אמצעי התשלום המקובלים</span>
            </span>
          </div>
          <div className="trust-item">
            <span className="trust-ico">
              <IconPhone />
            </span>
            <span>
              <b className="trust-title">ייעוץ בטלפון</b>
              <a href="tel:08-6233803" style={{ fontSize: 14, fontWeight: 700, direction: "ltr", textAlign: "right", textDecoration: "underline" }}>
                08-6233803
              </a>
            </span>
          </div>
        </div>
      </section>

      {selectedKit?.kit && selectedKit.cartProductId && (
        <KitOfferSheet
          key={selectedKit.id}
          kit={selectedKit}
          onClose={() => setKitId(null)}
          onAdd={(units) => {
            addMany([[selectedKit.cartProductId!, 0, "", 1, units]], true);
            setKitId(null);
          }}
        />
      )}
      {selectedKit && !selectedKit.kit && (
        <KitSheet
          key={selectedKit.id}
          kit={selectedKit}
          kOff={kOff}
          kSize={kSize}
          kErr={kErr}
          setKOff={setKOff}
          setKSize={setKSize}
          setKErr={setKErr}
          onClose={() => setKitId(null)}
          onAdd={(list) => {
            addMany(list, true);
            setKitId(null);
          }}
        />
      )}
    </main>
  );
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
          {showErrors && picks.some(({ selection }) => !selection.complete) && <span className="err">בחרו צבע ומידה זמינים לכל יחידה בערכה</span>}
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
              הוספת הערכה לסל ({count} פריטים)
            </button>
          </div>
        </div>
      </section>
    </>
  );
}

function KitSheet(props: {
  kit: Kit;
  kOff: Record<string, boolean>;
  kSize: Record<string, string>;
  kErr: boolean;
  setKOff: (v: Record<string, boolean>) => void;
  setKSize: (v: Record<string, string>) => void;
  setKErr: (v: boolean) => void;
  onClose: () => void;
  onAdd: (list: [string, number, string, number][]) => void;
}) {
  const { product } = useCatalog();
  const { kit } = props;
  const fixedPrice = kit.total !== undefined;
  const [colors, setColors] = useState<Record<string, number>>({});
  const view = useMemo(() => {
    let total = 0;
    let regular = 0;
    let count = 0;
    const rows = kit.items.map(([pid, qty]) => {
      const p = product(pid);
      if (!p) return null;
      const on = fixedPrice || !props.kOff[pid];
      const availableColor = p.choices?.find((choice) => choice.available)?.color;
      const color = colors[pid] ?? Math.max(0, p.colors.indexOf(availableColor ?? ""));
      const sizes = productSizeOptions(p, p.colors[color] || "").filter((option) => option.available);
      const size = sizes.find((option) => option.value === props.kSize[pid])?.value ?? (sizes.length === 1 ? sizes[0].value : "");
      const pr = kit.total ?? priceFor(p, qty);
      if (on) {
        total += pr;
        regular += qty * p.price;
        count += qty;
      }
      return { p, qty, on, sizes, size, color, pr };
    });
    return { rows: rows.filter((row): row is NonNullable<typeof row> => row !== null), total, regular, count };
  }, [kit, fixedPrice, product, colors, props.kOff, props.kSize]);

  return (
    <>
      <div className="backdrop on" onClick={props.onClose} />
      <section className="sheet" aria-label={kit.name}>
        <div className="sheet-h">
          <span style={{ fontSize: 18, fontWeight: 800 }}>{kit.name}</span>
          <button className="x" onClick={props.onClose} aria-label="סגירה">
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
                  onClick={() => props.setKOff({ ...props.kOff, [r.p.id]: !props.kOff[r.p.id] })}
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
                      props.setKErr(false);
                    }}>{r.p.colors.map((color, index) => <option key={color} value={index}>{color}</option>)}</select>}
                    {(r.sizes.length !== 1) && (
                      <select
                        className="plain"
                        aria-label={`מידה עבור ${r.p.name}`}
                        style={{ height: 36, minWidth: 88, boxShadow: `inset 0 0 0 1px ${props.kErr && r.on && !r.size ? "#B3261E" : "#CFCFCA"}`, border: 0 }}
                        value={r.size}
                        onChange={(e) => {
                          props.setKSize({ ...props.kSize, [r.p.id]: e.target.value });
                          props.setKErr(false);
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
          {props.kErr && <span className="err">בחרו מידה לכל פריט מסומן בערכה</span>}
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
                  props.setKErr(true);
                  return;
                }
                props.onAdd(sel.map((r) => [r.p.id, r.color, r.size, r.qty]));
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
