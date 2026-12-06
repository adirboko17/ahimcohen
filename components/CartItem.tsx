"use client";

import { useState } from "react";
import { colorLabel, phOf, type Product } from "@/lib/catalog";
import { useCatalog } from "@/lib/catalog-context";
import { cartProductImage } from "@/lib/product-selection";
import { productSizeOptions, sizeLabel } from "@/lib/sizes";
import { checkoutUnit, fmt } from "@/lib/pricing";
import { useStore } from "@/lib/store";
import type { CartLine, PackUnit } from "@/lib/types";
import { ProductImage } from "./ProductImage";

function cartEditOptions(product: Product, line: CartLine, savedVariant?: string) {
  if (line.packUnits) return null;
  if (product.setContents) {
    const variants = product.setContents.variants;
    const picked = variants.find(v => v.id === savedVariant);
    const available = new Set(product.choices?.filter(v => v.available).map(v => v.id));
    const editable = picked && variants.some(v => available.has(v.id) &&
      v.components.filter((part, index) => part !== picked.components[index]).length === 1);
    return editable ? { label: "עריכת בחירות בסט", color: false, size: false } : null;
  }

  const currentSize = sizeLabel(line.size) || "מידה אחת";
  const available = product.choices?.length ? product.choices.filter(choice => choice.available) : undefined;
  const otherColor = available
    ? available.some(choice => choice.color !== line.color)
    : product.colors.some(color => color !== line.color);
  const differsInSize = (size: string) => (sizeLabel(size) || "מידה אחת") !== currentSize;
  const otherSize = available
    ? available.some(choice => differsInSize(choice.size))
    : product.sizes.some(differsInSize);
  if (!otherColor && !otherSize) return null;
  return { label: otherColor && otherSize ? "שינוי צבע ומידה" : otherColor ? "שינוי צבע" : "שינוי מידה", color: otherColor, size: otherSize };
}

function CartPackParts({ units, sources, kit = false }: { units: PackUnit[]; sources: Product[]; kit?: boolean }) {
  return <ul className="cart-pack-parts" aria-label={kit ? "תכולת כל ערכה" : "תכולת כל מארז"}>
    {units.map(({ variantId, quantity }) => {
      const source = sources.find(item => item.choices?.some(v => v.id === variantId));
      const choice = source?.choices?.find(v => v.id === variantId);
      const photo = choice?.image ?? (kit ? source?.imgs?.[0] : undefined);
      const size = choice && sizeLabel(choice.size);
      return <li key={variantId}>
        {photo && <ProductImage src={photo} sizes="36px" maxWidth={120} alt="" />}
        <div className="cart-pack-selection">
          {kit && source && <strong className="cart-pack-product">{source.name}</strong>}
          {choice ? choice.optionsLabel || <>
            {choice.color && <bdi>{colorLabel(choice.color)}</bdi>}
            <span>{size && size !== "מידה אחת" ? <>מידה <bdi>{size}</bdi></> : "מידה אחת"}</span>
          </> : <>מק״ט <bdi>{variantId.split("/").pop()}</bdi></>}
        </div>
        <span className="cart-pack-unit-count">{quantity === 1 ? "יחידה אחת" : `${quantity} יחידות`}</span>
      </li>;
    })}
  </ul>;
}

function CartSetParts({ product, variantId, editing, disabled, onVariant }: {
  product: Product; variantId?: string; editing: boolean; disabled: boolean; onVariant: (id: string) => void;
}) {
  const catalog = useCatalog();
  const contents = product.setContents!;
  const picked = contents.variants.find(v => v.id === variantId);
  const available = new Set(editing ? product.choices?.filter(v => v.available).map(v => v.id) : []);
  return <ul className="cart-set-parts" aria-label="הפריטים בסט">{contents.productIds.map((id, index) => {
    const item = catalog.product(id);
    if (!item) return <li key={id}>פריט מהסט אינו זמין בקטלוג</li>;
    const choice = item.choices?.find(v => v.id === picked?.components[index]);
    const img = choice ? cartProductImage(item, { variantId: choice.id, color: choice.color, size: choice.size }) : item.imgs?.[0];
    const options = editing && picked ? contents.variants.filter(v => available.has(v.id) &&
      v.components.every((part, i) => i === index || part === picked.components[i])) : [];
    const label = (color: string, size: string) => [colorLabel(color), sizeLabel(size) || "מידה אחת"].filter(Boolean).join(" · ");
    return <li key={id}>
      <div className="cart-set-photo">{img ? <ProductImage src={img} sizes="52px" maxWidth={160} alt="" /> : phOf(item)}</div>
      <div className="cart-set-part-copy">
        <strong>{item.name}</strong>
        {options.some(v => v.id !== variantId) ? <select className="plain" aria-label={`צבע ומידה עבור ${item.name}`} disabled={disabled} value={variantId}
          onChange={e => onVariant(e.target.value)}>
          {!options.some(v => v.id === variantId) && <option value={variantId} disabled>הבחירה הנוכחית אינה זמינה</option>}
          {options.map(v => {
            const option = item.choices!.find(c => c.id === v.components[index])!;
            return <option key={v.id} value={v.id}>{label(option.color, option.size)}</option>;
          })}
        </select> : choice && <span className="muted">{label(choice.color, choice.size)}</span>}
      </div>
    </li>;
  })}</ul>;
}

export function CartItem({ line, product, disabled = false, unitNumber }: { line: CartLine; product: Product; disabled?: boolean; unitNumber?: number }) {
  const catalog = useCatalog();
  const { setQtyLine, setLineSelection, setUnitSelection, cartQuote } = useStore();
  const quoted = line.variantId ? cartQuote.quote?.lines[line.variantId] : undefined;
  const choice = line.variantId
    ? product.choices?.find(variant => variant.id === line.variantId)
    : product.choices?.find(variant => variant.color === line.color && variant.size === line.size);
  const base = choice?.price ?? line.unitPrice ?? product.price;
  const estimated = checkoutUnit(base, product.price, product.checkoutPrice, choice?.checkoutPrice);
  const total = quoted ? quoted.total * line.qty / quoted.quantity : line.qty * estimated;
  const regular = quoted ? quoted.regular * line.qty / quoted.quantity : line.qty * base;
  const [editing, setEditing] = useState(false);
  const [color, setColor] = useState(line.color);
  const [size, setSize] = useState(sizeLabel(line.size) || "מידה אחת");
  const set = product.setContents;
  const savedVariant = line.variantId ?? product.choices?.find(v => v.size === line.size && v.color === line.color)?.id;
  const editOptions = cartEditOptions(product, line, savedVariant);
  const [editVariant, setEditVariant] = useState(savedVariant);
  const selectedSetChoice = editing && set && product.choices?.find(v => v.id === editVariant && v.available);
  const sizes = set ? [] : productSizeOptions(product, color).filter((option) => option.available);
  const selected = sizes.find((option) => option.label === size);
  const preview = editing ? { color, size: selected?.value ?? "", variantId: undefined } : line;
  const img = cartProductImage(product, preview);
  const kit = !!product.kitItems;
  const sourceIds = !line.packUnits ? [] : product.kitItems ? product.kitItems.map(([id]) => id) : product.bundleSourceId ? [product.bundleSourceId] : [];
  const sources = sourceIds.flatMap(id => catalog.product(id) ?? []);
  const pack = line.packUnits?.length ? line.packUnits : undefined;
  const edit = () => {
    setEditVariant(savedVariant);
    setColor(line.color);
    setSize(sizeLabel(line.size) || "מידה אחת");
    setEditing(true);
  };

  return (
    <div className={set ? "cart-set-card" : pack ? "cart-pack-card" : "line"}>
      {!set && !pack && <div className="line-ph">
        {img ? <ProductImage src={img} sizes="80px" maxWidth={320} alt={product.name} /> : <span className="k cart-placeholder">{phOf(product)}</span>}
      </div>}
      <div className="cart-item-copy">
        <div className="cart-item-heading">
          {set ? <div className="cart-set-title"><b>סט מוצרים</b><small>{set.productIds.length} פריטים בסט</small></div>
            : pack ? <div className="cart-pack-title"><b>{product.name}</b><small>{pack.reduce((sum, unit) => sum + unit.quantity, 0)} {kit ? "פריטים בכל ערכה" : "יחידות בכל מארז"}</small></div>
            : <span>{unitNumber ? `יחידה ${unitNumber}` : product.name}</span>}
          {!unitNumber && <strong aria-live="polite" aria-busy={cartQuote.pending || undefined}>{cartQuote.error ? "המחיר לא זמין" : <>{regular > total && <s className="muted cart-item-was">{fmt(regular)}</s>}<span className="cart-item-price" data-estimated={cartQuote.pending || undefined}>{fmt(total)}</span></>}</strong>}
        </div>
        {set ? <CartSetParts product={product} variantId={editing ? editVariant : savedVariant} editing={editing} disabled={disabled} onVariant={setEditVariant} />
          : pack ? <CartPackParts units={pack} sources={sources} kit={kit} />
          : <span className="muted cart-item-meta">{[colorLabel(line.color), sizeLabel(line.size) || "מידה אחת"].filter(Boolean).join(" · ")}</span>}
        {!editing && editOptions && <button type="button" className="cart-edit-link" disabled={disabled} onClick={edit}>{editOptions.label}</button>}
        {editing && (
          <div className="cart-item-editor">
            {editOptions?.color && <label>
              צבע
              <select className="plain" aria-label={unitNumber ? `צבע ליחידה ${unitNumber}` : "צבע"} disabled={disabled} value={color} onChange={(event) => {
                const next = event.target.value;
                setColor(next);
                const nextSizes = productSizeOptions(product, next).filter(option => option.available);
                if (!nextSizes.some(option => option.label === size)) setSize(nextSizes.length === 1 ? nextSizes[0].label : "");
              }}>
                {!product.colors.includes(color) && <option value={color} disabled>{colorLabel(color)}</option>}
                {product.colors.map((value) => <option key={value} value={value} disabled={!productSizeOptions(product, value).some((option) => option.available)}>{colorLabel(value)}</option>)}
              </select>
            </label>}
            {editOptions?.size && <label>
              מידה
              <select className="plain" aria-label={unitNumber ? `מידה ליחידה ${unitNumber}` : "מידה"} disabled={disabled} value={selected?.label ?? ""} onChange={(event) => setSize(event.target.value)}>
                <option value="" disabled>בחרו מידה</option>
                {sizes.map((option) => <option key={option.label} value={option.label}>{option.label}</option>)}
              </select>
            </label>}
            <div className="cart-edit-actions">
              <button type="button" className="btn" disabled={disabled || !(set ? selectedSetChoice : selected)} onClick={() => {
                if (set && selectedSetChoice) setLineSelection(line.key, { color: "", size: selectedSetChoice.size });
                else if (!set && selected) (unitNumber ? setUnitSelection : setLineSelection)(line.key, { color, size: selected.label });
                setEditing(false);
              }}>שמירה</button>
              <button type="button" className="btn btn-line" disabled={disabled} onClick={() => setEditing(false)}>ביטול</button>
            </div>
          </div>
        )}
        <div className="cart-item-actions">
          {pack && <span className="cart-pack-qty-label">{kit ? "כמות ערכות" : "כמות מארזים"}</span>}
          {!unitNumber && <div className="qty-sm">
            <button disabled={disabled} onClick={() => setQtyLine(line.key, 1)} aria-label={set ? "הוספת סט" : pack ? "הוספת מארז" : "הוספה"}>+</button>
            <span className="cart-qty-value">{line.qty}</span>
            <button disabled={disabled} onClick={() => setQtyLine(line.key, -1)} aria-label={set ? "הפחתת סט" : pack ? "הפחתת מארז" : "הפחתה"}>−</button>
          </div>}
          {unitNumber && <button className="cart-edit-link" disabled={disabled} onClick={() => setQtyLine(line.key, 1)}>הוספת יחידה זהה</button>}
          <button className="cart-edit-link" disabled={disabled} onClick={() => setQtyLine(line.key, unitNumber ? -1 : -9999)}>{set ? "הסרת הסט" : kit && pack ? "הסרת הערכה" : pack ? "הסרת המארז" : unitNumber ? "הסרת יחידה" : "הסרה"}</button>
        </div>
      </div>
    </div>
  );
}
