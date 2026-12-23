"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { canonicalBrandName } from "@/lib/brands";
import { useCatalog } from "@/lib/catalog-context";
import { storefrontOffers, type OfferSettings, type StorefrontOffer, type ProductPromotion } from "@/lib/storefront-offers";
import { MobileFilterSheet } from "./MobileFilterSheet";
import { OfferOptions } from "./OfferOptions";
import { ProductImage } from "./ProductImage";
import { ProductBrand } from "./ProductBrand";
import { PromotionBadge } from "./PromotionBadge";
import { IconBag, IconFilter, IconTag } from "./icons";
import { ProductTile } from "./ProductTile";

export function rankFeaturedOffers<T>(items: T[], featured: readonly string[] | undefined, id: (item: T) => string) {
  if (!featured?.length) return items;
  const rank = new Map(featured.map((value, index) => [value, index]));
  return items.slice().sort((a, b) => (rank.get(id(a)) ?? featured.length) - (rank.get(id(b)) ?? featured.length));
}

export function OfferTile({ deal, options = deal.options ?? [deal], priority }: { deal: ProductPromotion; options?: StorefrontOffer[]; priority: boolean }) {
  return deal.options
    ? <BundleTile options={options} priority={priority} />
    : <ProductTile p={{ ...deal.product, price: deal.price, was: deal.regular, deal: undefined }}
        imageSrc={deal.saleVariant?.image} selectedColor={deal.saleVariant?.color} selectedSize={deal.saleVariant?.size} priority={priority} />;
}

function BundleTile({ options, priority }: { options: StorefrontOffer[]; priority: boolean }) {
  const { product, title, href, saleVariant } = options[0];
  const image = saleVariant?.image ?? product.imgs?.[0];
  return <article className="quantity-card">
    <Link href={href} className="quantity-image" aria-label={title} tabIndex={-1}>
      {image ? <ProductImage src={image} alt="" loading={priority ? "eager" : "lazy"} /> : <IconBag size={64} />}
      <ProductBrand name={product.brand} />
      <span className="pt-badges"><PromotionBadge kind={product.promotion ?? "quantity"} /></span>
    </Link>
    <div className="quantity-body">
      <h2><Link href={href}>{title}</Link></h2>
      <OfferOptions options={options} />
    </div>
  </article>;
}

function purchaseLabel({ bundle }: StorefrontOffer) {
  return bundle ? `${bundle.quantity} ${bundle.quantityLabel}` : "יחידה אחת";
}

function OffersCatalog({ offers, featured = [] }: { offers: ProductPromotion[]; featured?: readonly string[] }) {
  const [quantity, setQuantity] = useState("");
  const [brand, setBrand] = useState("");
  const [sort, setSort] = useState("featured");
  const [sheet, setSheet] = useState(false);
  const brands = new Set<string>();
  const quantities = new Map<string, number>();
  const visible = [];
  for (const deal of sort === "featured" ? rankFeaturedOffers(offers, featured, deal => deal.product.id) : offers) {
    const name = canonicalBrandName(deal.product.brand);
    if (name) brands.add(name);
    const tiers = deal.options ?? [deal];
    for (const tier of tiers) quantities.set(purchaseLabel(tier), tier.bundle?.quantity ?? 1);
    const options = quantity ? tiers.filter(tier => purchaseLabel(tier) === quantity) : tiers;
    if (!options.length || (brand && name !== brand)) continue;
    visible.push({ deal, options, price: Math.min(...options.map(o => o.price)), saving: Math.max(...options.map(o => o.regular - o.price)) });
  }
  if (sort === "saving") visible.sort((a, b) => b.saving - a.saving);
  if (sort === "asc") visible.sort((a, b) => a.price - b.price);
  if (sort === "desc") visible.sort((a, b) => b.price - a.price);
  const filtered = Boolean(quantity || brand);
  const clear = () => { setQuantity(""); setBrand(""); };
  const count = visible.length === 1 ? "מוצר אחד" : `${visible.length} מוצרים`;
  const filters = <>
    <div className="filter-block"><strong>כמות במבצע</strong><div className="filter-options">
      {Array.from(quantities).sort((a, b) => a[1] - b[1]).map(([label]) =>
        <button type="button" key={label} className={`mini${quantity === label ? " on" : ""}`} aria-pressed={quantity === label}
          onClick={() => setQuantity(quantity === label ? "" : label)}>{label}</button>)}
    </div></div>
    {brands.size > 1 && <div className="filter-block"><strong>מותג</strong><div className="filter-options filter-options-list">
      {Array.from(brands).sort((a, b) => a.localeCompare(b, "he")).map(name =>
        <button type="button" key={name} className="checkline" aria-pressed={brand === name} onClick={() => setBrand(brand === name ? "" : name)}>
          <span className={`box${brand === name ? " on" : ""}`} aria-hidden="true" />{name}
        </button>)}
    </div></div>}
  </>;
  const sorting = <select className="plain" aria-label="מיון מבצעים" value={sort} onChange={e => setSort(e.target.value)}>
    <option value="featured">מומלצים</option><option value="saving">החיסכון הגבוה ביותר</option>
    <option value="asc">מחיר מהנמוך לגבוה</option><option value="desc">מחיר מהגבוה לנמוך</option>
  </select>;
  return <>
    <header className="offers-catalog-heading"><h1 className="k page-title">המבצעים שלנו</h1>
      {!!offers.length && <span className="muted" role="status">{count}</span>}
    </header>
    {!offers.length ? <div className="offers-empty"><span className="offers-empty-icon"><IconTag size={28} /></span><p>כרגע אין מוצרים במבצע.</p></div> : <>
      <div className="filter-bar mob-grid offer-mobile-tools">
        <button className="btn" aria-haspopup="dialog" aria-expanded={sheet} onClick={() => setSheet(true)}><IconFilter />סינון{filtered ? ` (${Number(!!brand) + Number(!!quantity)})` : ""}</button>
        {sorting}
      </div>
      <div className="cat-layout">
        <aside className="filters desk" aria-label="סינון מבצעים">
          <div className="offer-filter-heading"><strong>סינון</strong>{filtered && <button type="button" onClick={clear}>ניקוי</button>}</div>
          {filters}
        </aside>
        <div className="offers-results">
          <div className="sort-row desk"><label>מיון {sorting}</label></div>
          {visible.length ? <div className="product-grid">
            {visible.map(({ deal, options }, index) => <OfferTile key={deal.product.id} deal={deal} options={options} priority={index < 2} />)}
          </div> : <div className="empty"><p>אין מבצעים שמתאימים לסינון שבחרת.</p><button type="button" className="btn" onClick={clear}>ניקוי המסננים</button></div>}
        </div>
      </div>
      {sheet && <MobileFilterSheet onClose={() => setSheet(false)} footer={close => <>
        <button type="button" className="btn btn-line" onClick={clear}>ניקוי</button>
        <button type="button" className="btn" onClick={close}>הצגת תוצאות ({visible.length})</button>
      </>}>{filters}</MobileFilterSheet>}
    </>}
  </>;
}

export function QuantityOffersView({ showProductDiscounts = false, ...settings }: OfferSettings & { showProductDiscounts?: boolean }) {
  const { products, product: findProduct } = useCatalog();
  const { discounted, bundles } = useMemo(() => storefrontOffers(products, findProduct, settings),
    [products, findProduct, settings]);
  const title = showProductDiscounts ? "המבצעים שלנו" : "מבצעי כמות";
  return <main className="quantity-page wrap">
    <div className="crumbs"><Link href="/">בית</Link><span>/</span><span className="now">{title}</span></div>
    {showProductDiscounts ? <OffersCatalog offers={[...discounted, ...bundles]} featured={settings.featuredOfferIds} /> : <>
      <header className="quantity-hero">
        <div className="quantity-hero-copy">
          <span className="quantity-eyebrow">לעבודה. לצוות. לכמות.</span>
          <h1 className="k">{title}</h1><p>יותר יחידות. יותר משתלם.</p>
          <span>הכמות, המחיר הכולל והמחיר ליחידה - הכל לפניכם.</span>
        </div>
        <div className="quantity-hero-count"><span className="k">{bundles.length.toLocaleString("he-IL")}</span><span>הצעות כמות במקום אחד</span></div>
      </header>
      {bundles.length ? <section className="quantity-grid" aria-label="מבצעי כמות">
        {bundles.map(({ product, options }, i) => <BundleTile key={product.id} options={options.filter(o => o.bundle)} priority={i < 2} />)}
      </section> : <div className="empty"><p style={{ fontSize: 18 }}>אין כרגע מבצעי כמות להצגה.</p>
        <Link href="/" className="btn btn-line" style={{ minHeight: 48, padding: "12px 24px" }}>חזרה לדף הבית</Link>
      </div>}
    </>}
  </main>;
}
