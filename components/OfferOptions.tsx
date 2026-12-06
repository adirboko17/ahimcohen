import Link from "next/link";
import { fmt } from "@/lib/pricing";
import type { StorefrontOffer } from "@/lib/storefront-offers";

export function OfferOptions({ options, compact = false, duplicate = false }: {
  options: StorefrontOffer[];
  compact?: boolean;
  duplicate?: boolean;
}) {
  const unitPrices = options.map(option => Math.round((option.bundle?.unitPrice ?? option.price) * 100));
  const lowest = Math.min(...unitPrices);
  const bestIndex = unitPrices.length > 1 && unitPrices.indexOf(lowest) === unitPrices.lastIndexOf(lowest)
    ? unitPrices.indexOf(lowest) : -1;
  return <ul className="offer-options" data-compact={compact || undefined}>
    {options.map(({ href, title, price, regular, bundle }, index) => {
      const label = bundle ? `${bundle.quantity} ${bundle.quantityLabel}` : "יחידה אחת";
      const roundedUnit = bundle && Math.abs(bundle.unitPrice - Math.round(bundle.unitPrice * 100) / 100) > 0.000001;
      const saving = `חיסכון ${fmt(regular - price)}`;
      return <li key={href}>
        <Link href={href} tabIndex={duplicate ? -1 : undefined}
          aria-label={`${title}, ${label} ב־${fmt(price)} במקום ${fmt(regular)}, ${saving}${compact && index === bestIndex ? ", הכי משתלם ליחידה" : ""}`}>
          <span className="offer-option-line">
            <span className="offer-option-count">{label}</span>
            <strong><bdi>{fmt(price)}</bdi></strong>
            {compact && index === bestIndex && <small className="offer-best-unit" title="המחיר הנמוך ביותר ליחידה">הכי משתלם</small>}
            {compact ? <span className="offer-option-saving">{saving}</span> : <span className="offer-option-arrow" aria-hidden="true">←</span>}
          </span>
          {!compact && <span className="offer-option-detail">
            <s><bdi>{fmt(regular)}</bdi></s>
            {bundle && <span>{roundedUnit ? "כ־" : ""}<bdi>{fmt(bundle.unitPrice)}</bdi> {bundle.unitLabel}</span>}
            <span className="offer-option-saving">{saving}</span>
          </span>}
        </Link>
      </li>;
    })}
  </ul>;
}
