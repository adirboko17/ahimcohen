"use client";

import { useState } from "react";
import { colorLabel, phOf, type Product } from "@/lib/catalog";
import { useCompleteCatalog } from "@/lib/catalog-context";
import { eligibleGiftIds, type PublicCartRewards } from "@/lib/cart-rewards";
import { cartProductImage } from "@/lib/product-selection";
import { fmt } from "@/lib/pricing";
import { productSizeOptions, sizeLabel } from "@/lib/sizes";
import { useStore } from "@/lib/store";
import type { CartLine } from "@/lib/types";
import { IconGift } from "./icons";
import { ProductImage } from "./ProductImage";

type Gift = PublicCartRewards["gifts"][number];

function availableColors(product: Product) {
  return product.colors.filter(color => productSizeOptions(product, color).some(option => option.available));
}

function GiftPicker({ product, line, disabled, onSave, onCancel }: {
  product: Product; line?: CartLine; disabled: boolean; onSave: (selection: { color: string; size: string }) => void; onCancel?: () => void;
}) {
  const colors = availableColors(product);
  const [color, setColor] = useState(line && colors.includes(line.color) ? line.color : colors[0] ?? "");
  const sizes = productSizeOptions(product, color).filter(option => option.available);
  const [size, setSize] = useState(() => {
    const current = line && sizes.find(option => option.value === line.size)?.label;
    return current ?? (sizes.length === 1 ? sizes[0].label : "");
  });
  const selected = sizes.find(option => option.label === size);
  if (!colors.length) return <p className="err">המתנה אזלה מהמלאי כרגע.</p>;
  return <div className="cart-item-editor cart-gift-picker">
    {colors.length > 1 && <label>צבע
      <select className="plain" disabled={disabled} value={color} onChange={event => {
        const next = event.target.value;
        setColor(next);
        const nextSizes = productSizeOptions(product, next).filter(option => option.available);
        if (!nextSizes.some(option => option.label === size)) setSize(nextSizes.length === 1 ? nextSizes[0].label : "");
      }}>
        {colors.map(value => <option key={value} value={value}>{colorLabel(value)}</option>)}
      </select>
    </label>}
    {sizes.length > 1 && <label>מידה
      <select className="plain" disabled={disabled} value={selected?.label ?? ""} onChange={event => setSize(event.target.value)}>
        <option value="" disabled>בחרו מידה</option>
        {sizes.map(option => <option key={option.label} value={option.label}>{option.label}</option>)}
      </select>
    </label>}
    <div className="cart-edit-actions">
      <button type="button" className="btn" disabled={disabled || !selected} onClick={() => selected && onSave({ color, size: selected.label })}>
        {line ? "שמירה" : "הוספת המתנה לסל"}
      </button>
      {onCancel && <button type="button" className="btn btn-line" disabled={disabled} onClick={onCancel}>ביטול</button>}
    </div>
  </div>;
}

function GiftCard({ gift, product, line, disabled }: { gift: Gift; product: Product; line?: CartLine; disabled: boolean }) {
  const { setGift } = useStore();
  const [editing, setEditing] = useState(false);
  const choice = line && product.choices?.find(variant => variant.id === line.variantId);
  const img = cartProductImage(product, line ?? { color: availableColors(product)[0] ?? "", size: "" });
  const save = (selection: { color: string; size: string }) => {
    setGift(gift.id, selection);
    setEditing(false);
  };
  return <div className="line cart-gift" data-claimed={!!line || undefined}>
    <div className="line-ph">
      {img ? <ProductImage src={img} sizes="80px" maxWidth={320} alt={product.name} /> : <span className="k cart-placeholder">{phOf(product)}</span>}
      <span className="cart-gift-badge"><IconGift size={16} /></span>
    </div>
    <div className="cart-item-copy">
      <div className="cart-item-heading">
        <span>{line ? gift.title : `זכיתם ב${gift.title} מתנה!`}</span>
        <strong>{choice && <s className="muted cart-item-was">{fmt(choice.price)}</s>}<span className="cart-item-price">מתנה</span></strong>
      </div>
      {line ? <span className="muted cart-item-meta">{[colorLabel(line.color), sizeLabel(line.size) || "מידה אחת"].filter(Boolean).join(" · ")}</span>
        : <span className="muted cart-item-meta">בקנייה מעל {fmt(gift.threshold)}. בחרו את המתנה שלכם והיא תתווסף לסל בחינם.</span>}
      {line && !editing && <div className="cart-item-actions">
        <button type="button" className="cart-edit-link" disabled={disabled} onClick={() => setEditing(true)}>שינוי בחירה</button>
        <button type="button" className="cart-edit-link" disabled={disabled} onClick={() => setGift(gift.id, null)}>הסרה</button>
      </div>}
      {(!line || editing) && <GiftPicker product={product} line={line} disabled={disabled} onSave={save} onCancel={line ? () => setEditing(false) : undefined} />}
    </div>
  </div>;
}

export function CartGifts({ disabled = false }: { disabled?: boolean }) {
  const { cart, cartRewards, cartQuote } = useStore();
  const quote = cartQuote.quote ?? cartQuote.previousQuote;
  const eligible = quote ? eligibleGiftIds(cartRewards, quote.giftBasis) : new Set<string>();
  const claimed = new Map(cart.flatMap(line => line.gift ? [[line.gift, line] as const] : []));
  const gifts = cartRewards.gifts.filter(gift => gift.productId && (claimed.has(gift.id) || eligible.has(gift.id)));
  const { product } = useCompleteCatalog(gifts.length > 0);
  if (!gifts.length) return null;
  return <section className="cart-gifts" aria-label="מתנות בקנייה" aria-busy={cartQuote.pending || undefined}>
    {gifts.map(gift => {
      const item = product(gift.productId!);
      return item ? <GiftCard key={gift.id} gift={gift} product={item} line={claimed.get(gift.id)} disabled={disabled || cartQuote.pending} /> : null;
    })}
  </section>;
}
