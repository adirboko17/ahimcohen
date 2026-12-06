"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { fmt } from "@/lib/pricing";
import type { ProductPromotion } from "@/lib/storefront-offers";
import { ProductImage } from "./ProductImage";

const INTERVAL = 6000;

export function HeroDeals({ deals }: { deals: ProductPromotion[] }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [visible, setVisible] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const currentIndex = deals.length ? index % deals.length : 0;
  const current = deals[currentIndex];
  const playing = deals.length > 1 && visible && pageVisible && !paused && !hovered && !focused && !pressed && !reducedMotion;

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotion = () => setReducedMotion(preference.matches);
    const syncVisibility = () => setPageVisible(!document.hidden);
    syncMotion();
    syncVisibility();
    preference.addEventListener("change", syncMotion);
    document.addEventListener("visibilitychange", syncVisibility);
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.25 });
    if (root.current) observer.observe(root.current);
    return () => {
      observer.disconnect();
      preference.removeEventListener("change", syncMotion);
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }, [deals.length > 0]);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => setIndex(value => (value + 1) % deals.length), INTERVAL);
    return () => window.clearTimeout(timer);
  }, [playing, current?.href, deals.length]);

  if (!current) return null;
  const photo = current.saleVariant?.image ?? current.product.imgs?.[0];
  const image = photo && photo !== failedImage ? photo : undefined;
  const quantityLabel = current.bundle && `${current.bundle.quantity} ${current.bundle.quantityLabel}`;
  const tiers = current.options?.filter(option => option.bundle) ?? [];
  const compare = tiers.length > 1;
  const savings = tiers.slice(0, 2).map(({ bundle, price, regular }) =>
    `${bundle!.quantity} ${bundle!.quantityLabel} · חיסכון ${fmt(regular - price)}`);
  const label = compare ? `${current.title}, ${savings.join(", ")}. לכל האפשרויות`
    : `${current.title} · ${quantityLabel ? `${quantityLabel} ב־` : ""}${fmt(current.price)} במקום ${fmt(current.regular)}`;

  return (
    <div
      ref={root}
      className="hero-deal-rotator"
      role="region"
      aria-label="מבצעים מתחלפים"
      onPointerEnter={event => { if (event.pointerType === "mouse") setHovered(true); }}
      onPointerLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
    >
      <Link href={compare ? "/offers" : current.href} className={`hero-deal${image ? " hero-deal-image-link" : ""}`} onPointerDown={() => setPressed(true)} onPointerUp={() => setPressed(false)} onPointerCancel={() => setPressed(false)} onPointerLeave={() => setPressed(false)} aria-label={label}>
        <span key={current.href} className={`hero-deal-slide${image ? " hero-deal-with-image" : ""}`}>
          {image && <span className="hero-deal-thumbnail">
            <ProductImage src={image} alt="" sizes="(max-width: 767px) 80px, 96px" maxWidth={192} width={96} height={96} onError={() => setFailedImage(image)} />
          </span>}
          <span className="hero-deal-copy">
            <span className="hero-deal-name">{current.title}</span>
            {compare ? <span className="hero-deal-comparison">{savings.map(line => <span key={line}>{line}</span>)}</span> : <span className="hero-deal-description">
              {quantityLabel && <span className="hero-deal-quantity">{quantityLabel}</span>}
              <strong><bdi>{fmt(current.price)}</bdi></strong>
              {quantityLabel ? <span>חיסכון {fmt(current.regular - current.price)}</span> : <s><bdi>{fmt(current.regular)}</bdi></s>}
            </span>}
          </span>
        </span>
      </Link>
      {deals.length > 1 && (
        <div className="hero-deal-controls">
          <button type="button" onClick={() => setIndex(value => (value + 1) % deals.length)} aria-label="למבצע הבא" title="למבצע הבא">←</button>
          {reducedMotion ? <span className="hero-deal-count">{currentIndex + 1}/{deals.length}</span> : (
            <button type="button" onClick={() => setPaused(value => !value)} aria-label={paused ? "הפעלת החלפת המבצעים" : "עצירת החלפת המבצעים"} aria-pressed={paused} title={paused ? "הפעלת החלפת המבצעים" : "עצירת החלפת המבצעים"}>
              <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">{paused ? <path d="M4 2 13 8 4 14Z" fill="currentColor" /> : <path d="M5 3v10M11 3v10" stroke="currentColor" strokeWidth="3" />}</svg>
              <span className="hero-deal-count" aria-hidden="true">{currentIndex + 1}/{deals.length}</span>
            </button>
          )}
        </div>
      )}
      <span className="hero-deal-progress" aria-hidden="true">
        <span key={`${current.href}-${playing}`} className={playing ? "is-playing" : ""} />
      </span>
    </div>
  );
}
