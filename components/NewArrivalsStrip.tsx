"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { startLoopAutoplay } from "@/lib/brand-carousel-autoplay";
import type { Product } from "@/lib/catalog";
import { latestArrivals } from "@/lib/home-sections";
import { fmt, shownPrice } from "@/lib/pricing";
import { ProductImage } from "./ProductImage";
import { PromotionBadge } from "./PromotionBadge";

function arrivalLoopLength(track: HTMLElement) {
  return track.firstElementChild?.getBoundingClientRect().width ?? 0;
}

export function NewArrivalsStrip({ products }: { products: Product[] }) {
  const latest = useMemo(() => latestArrivals(products), [products]);

  const trackRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [looping, setLooping] = useState(false);
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    const track = trackRef.current;
    const list = track?.firstElementChild;
    if (!track || !list) return;
    const measure = () => setLooping(latest.length > 1 && arrivalLoopLength(track) > track.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(track);
    observer.observe(list);
    measure();
    return () => observer.disconnect();
  }, [latest.length]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || !looping || hovered) return;
    return startLoopAutoplay(track, arrivalLoopLength).stop;
  }, [looping, hovered]);

  if (!latest.length) return null;

  return (
    <section className="new-arrivals" aria-labelledby={titleId}>
      <div className="new-arrivals-inner">
        <h2 id={titleId} className="k new-arrivals-heading">חדש באתר</h2>
        <div
          className="new-arrivals-track scroller"
          ref={trackRef}
          onPointerEnter={(event) => { if (event.pointerType === "mouse") setHovered(true); }}
          onPointerLeave={(event) => { if (event.pointerType === "mouse") setHovered(false); }}
        >
          {(looping ? [false, true] : [false]).map((copy) => (
            <ul key={String(copy)} className={copy ? "new-arrivals-list new-arrivals-copy" : "new-arrivals-list"} aria-hidden={copy || undefined} role="list">
              {latest.map(({ product, image }) => (
                <li key={product.id}>
                  <Link href={`/p/${encodeURIComponent(product.id)}`} prefetch={false} tabIndex={copy ? -1 : undefined}>
                    <ProductImage src={image} alt="" sizes="48px" maxWidth={160} width={48} height={48} />
                    <span className="new-arrivals-product">
                      <span className="new-arrivals-name" dir="auto">{product.name}</span>
                      <span className="new-arrivals-price-row"><bdi className="new-arrivals-price">{fmt(shownPrice(product.price, product.was, product.offerPrice).price)}</bdi>
                        {product.promotion && <PromotionBadge kind={product.promotion} />}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>
    </section>
  );
}
