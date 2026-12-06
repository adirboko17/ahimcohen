"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { colorLabel, phOf } from "@/lib/catalog";
import { useCompleteCatalog } from "@/lib/catalog-context";
import { cartRecommendations, type CartSuggestion } from "@/lib/cart-recommendations";
import { fmt } from "@/lib/pricing";
import { sizeLabel } from "@/lib/sizes";
import { useStore } from "@/lib/store";
import { IconPlus } from "./icons";
import { ProductImage } from "./ProductImage";

type SuggestionOption = CartSuggestion["options"][number];

function optionLabel({ variant }: SuggestionOption) {
  return variant.optionsLabel || [colorLabel(variant.color), sizeLabel(variant.size)].filter(Boolean).join(" · ") || "מידה אחת";
}

function SuggestionPicker({ suggestion, disabled, onClose, onAdd }: {
  suggestion: CartSuggestion;
  disabled: boolean;
  onClose: () => void;
  onAdd: (option: SuggestionOption) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [variantId, setVariantId] = useState("");
  const { product, options } = suggestion;
  const selected = options.find(option => option.variant.id === variantId);

  useEffect(() => {
    const panel = dialog.current;
    if (panel && !panel.open) panel.showModal();
  }, []);

  return <dialog ref={dialog} className="cart-suggestion-dialog" aria-labelledby={titleId} onClose={onClose}>
    <form onSubmit={event => {
      event.preventDefault();
      if (disabled || !selected) return;
      dialog.current?.close();
      onAdd(selected);
    }}>
      <header>
        <h2 id={titleId}>{product.name}</h2>
        <button type="button" className="x" aria-label="סגירה" onClick={() => dialog.current?.close()}>×</button>
      </header>
      <label>
        אפשרות
        <select value={selected?.variant.id ?? ""} required autoFocus disabled={disabled}
          onChange={event => setVariantId(event.target.value)}>
          <option value="" disabled>בחרו אפשרות</option>
          {options.map(option => <option key={option.variant.id} value={option.variant.id}>{optionLabel(option)} · {fmt(option.price)}</option>)}
        </select>
      </label>
      <button type="submit" className="btn btn-yellow" disabled={disabled || !selected}>הוספה לסל</button>
    </form>
  </dialog>;
}

export function CartRewardSuggestions({ disabled }: { disabled: boolean }) {
  const { cart, cartRewards, cartQuote, addMany, cartOpen } = useStore();
  const { products, ready } = useCompleteCatalog(cart.length > 0);
  const [choosing, setChoosing] = useState<string | null>(null);
  const quote = cartQuote.quote;
  const result = useMemo(() => ready && quote && cart.length
    ? cartRecommendations(products, cart, cartRewards, quote) : null, [products, cart, cartRewards, quote, ready]);
  if (!result?.next || !result.suggestions.length) return null;
  const { next, suggestions } = result;
  const active = suggestions.find(({ product }) => product.id === choosing);
  const add = ({ product }: CartSuggestion, { variant }: SuggestionOption) => {
    if (disabled) return;
    setChoosing(null);
    addMany([[product.id, Math.max(0, product.colors.indexOf(variant.color)), variant.size, 1]], cartOpen);
  };
  return <section className="cart-reward-suggestions" aria-label="מוצרים להשלמת ההטבה">
    <h3>חסרים <bdi>{fmt(next.remaining)}</bdi> {next.kind === "shipping" ? "למשלוח חינם" : `לקבלת ${next.label}`}</h3>
    <ul>{suggestions.map(suggestion => {
      const { product, options } = suggestion;
      const first = options[0];
      const image = first.variant.image ?? product.imgs?.[0];
      const multiple = options.length > 1;
      return <li key={product.id} className="cart-suggestion">
        <div className="cart-suggestion-photo">{image
          ? <ProductImage src={image} sizes="52px" maxWidth={160} alt="" /> : <span>{phOf(product)}</span>}</div>
        <div className="cart-suggestion-copy">
          <strong>{product.name}</strong>
          <span>{first.price !== options.at(-1)?.price && "החל מ־"}<bdi>{fmt(first.price)}</bdi></span>
        </div>
        <button className="btn btn-line" type="button" disabled={disabled}
          aria-haspopup={multiple ? "dialog" : undefined} aria-label={`הוספת ${product.name} לסל`}
          onClick={() => multiple ? setChoosing(product.id) : add(suggestion, first)}>
          <IconPlus size={15} /> הוספה
        </button>
      </li>;
    })}</ul>
    {active && <SuggestionPicker key={active.product.id} suggestion={active} disabled={disabled}
      onClose={() => setChoosing(null)} onAdd={option => add(active, option)} />}
  </section>;
}
