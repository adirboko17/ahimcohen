"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { colorLabel, phOf, pickVariant } from "@/lib/catalog";
import { useCompleteCatalog } from "@/lib/catalog-context";
import { cartRecommendations, type CartSuggestion } from "@/lib/cart-recommendations";
import { checkoutUnit, fmt } from "@/lib/pricing";
import { sizeLabel } from "@/lib/sizes";
import { useStore } from "@/lib/store";
import { IconPlus } from "./icons";
import { ProductImage } from "./ProductImage";

type SuggestionOption = CartSuggestion["options"][number];

export function useCartSuggestionSelection() {
  const [pending, setPending] = useState<CartSuggestion[]>([]);
  return {
    pending,
    onChoose: (suggestion: CartSuggestion) => setPending(current => current.some(item => item.product.id === suggestion.product.id)
      ? current : [...current, suggestion]),
    onRemove: (id: string) => setPending(current => current.filter(item => item.product.id !== id)),
  };
}

function optionLabel({ variant }: SuggestionOption) {
  return variant.optionsLabel || [colorLabel(variant.color), sizeLabel(variant.size)].filter(Boolean).join(" · ") || "מידה אחת";
}

function SuggestionPicker({ suggestion, disabled, onRemove, onAdd }: {
  suggestion: CartSuggestion;
  disabled: boolean;
  onRemove: () => void;
  onAdd: (option: SuggestionOption) => void;
}) {
  const input = useRef<HTMLSelectElement>(null);
  const [variantId, setVariantId] = useState("");
  const { product, options } = suggestion;
  const selected = options.find(option => option.variant.id === variantId);
  const image = (selected ?? options[0])?.variant.image ?? product.imgs?.[0];

  useEffect(() => {
    input.current?.focus();
  }, []);

  return <div className="line cart-suggestion-pending">
    <div className="line-ph">{image ? <ProductImage src={image} sizes="80px" maxWidth={320} alt="" />
      : <span className="k cart-placeholder">{phOf(product)}</span>}</div>
    <div className="cart-item-copy">
      <div className="cart-item-heading"><span>{product.name}</span>{selected && <strong><bdi>{fmt(selected.price)}</bdi></strong>}</div>
      <div className="cart-item-editor">
        {options.length > 0 ? <label className="cart-suggestion-choice">מידה או אפשרות
          <select ref={input} className="plain" value={selected?.variant.id ?? ""} disabled={disabled}
            onChange={event => setVariantId(event.target.value)}>
            <option value="" disabled>בחרו מידה או אפשרות</option>
            {options.map(option => <option key={option.variant.id} value={option.variant.id}>{optionLabel(option)} · {fmt(option.price)}</option>)}
          </select>
        </label> : <p className="err cart-suggestion-choice">המוצר כבר לא זמין.</p>}
        <div className="cart-edit-actions">
          <button type="button" className="btn" disabled={disabled || !selected} onClick={() => selected && onAdd(selected)}>שמירה</button>
          <button type="button" className="btn btn-line" disabled={disabled} onClick={onRemove}>הסרה</button>
        </div>
      </div>
    </div>
  </div>;
}

export function CartRewardSuggestions({ disabled, pending, onChoose, onRemove }: {
  disabled: boolean;
  pending: CartSuggestion[];
  onChoose: (suggestion: CartSuggestion) => void;
  onRemove: (id: string) => void;
}) {
  const { cart, cartRewards, cartQuote, addMany, cartOpen } = useStore();
  const { products, product, ready } = useCompleteCatalog(cart.length > 0 || pending.length > 0);
  const quote = cartQuote.quote ?? cartQuote.previousQuote;
  const result = useMemo(() => {
    if (!ready || !quote || !cart.length) return null;
    const queued = new Set(pending.map(suggestion => suggestion.product.id));
    return cartRecommendations(products.filter(item => !queued.has(item.id)), cart, cartRewards, quote);
  }, [products, cart, cartRewards, quote, ready, pending]);
  const add = ({ product }: CartSuggestion, { variant }: SuggestionOption) => {
    if (disabled) return;
    const colorIndex = Math.max(0, product.colors.indexOf(variant.color));
    const live = pickVariant(product, product.colors[colorIndex] ?? "", variant.size);
    if (!live?.available || live.id !== variant.id) return;
    addMany([[product.id, colorIndex, live.size, 1]], cartOpen);
    onRemove(product.id);
  };
  return <>
    {pending.map(suggestion => {
      const item = product(suggestion.product.id);
      const options = item ? suggestion.options.flatMap(option => {
        const color = item.colors.includes(option.variant.color) ? option.variant.color : item.colors[0] ?? "";
        const live = pickVariant(item, color, option.variant.size);
        return live?.available && live.id === option.variant.id
          ? [{ variant: live, price: checkoutUnit(live.price, item.price, item.checkoutPrice, live.checkoutPrice) }]
          : [];
      }) : [];
      const current = { product: item ?? suggestion.product, options };
      return <SuggestionPicker key={current.product.id} suggestion={current} disabled={disabled}
        onRemove={() => onRemove(current.product.id)} onAdd={option => add(current, option)} />;
    })}
    {result?.next && result.suggestions.length > 0 && (
      <section className="cart-reward-suggestions" aria-label="מוצרים להשלמת ההטבה" aria-busy={cartQuote.pending || undefined}>
        <h3>חסרים <bdi>{fmt(result.next.remaining)}</bdi> {result.next.kind === "shipping" ? "למשלוח חינם" : `לקבלת ${result.next.label}`}</h3>
        <ul>{result.suggestions.map(suggestion => {
          const { product, options } = suggestion;
          const first = options[0];
          const image = first.variant.image ?? product.imgs?.[0];
          return <li key={product.id} className="cart-suggestion">
            <div className="cart-suggestion-photo">{image
              ? <ProductImage src={image} sizes="52px" maxWidth={160} alt="" /> : <span>{phOf(product)}</span>}</div>
            <div className="cart-suggestion-copy">
              <strong>{product.name}</strong>
              <span>{first.price !== options.at(-1)?.price && "החל מ־"}<bdi>{fmt(first.price)}</bdi></span>
            </div>
            <button className="btn btn-line" type="button" disabled={disabled || cartQuote.pending}
              aria-label={`הוספת ${product.name} לסל`}
              onClick={() => options.length > 1 ? onChoose(suggestion) : add(suggestion, first)}>
              <IconPlus size={15} /> הוספה
            </button>
          </li>;
        })}</ul>
      </section>
    )}
  </>;
}
