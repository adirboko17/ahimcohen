"use client";

import { useRef, useState } from "react";
import type { AdminKit } from "@/lib/admin/models";
import type { Product } from "@/lib/catalog";
import { useCatalog } from "@/lib/catalog-context";
import { kitRegularTotal, sellableChoices } from "@/lib/kits";
import { fmt } from "@/lib/pricing";
import { AdminForm, AdminProductField } from "./AdminControls";
import { IconPlus, IconTrash } from "./icons";

function kitProductUnavailable(item: Product) {
  if (sellableChoices(item).length) return;
  return item.choices?.length && item.choices.every((choice) => !choice.available) ? "אזל מהמלאי" : "לא זמין לצירוף לחבילה";
}

export function AdminKitEditor({ item }: { item?: AdminKit }) {
  const { product } = useCatalog();
  const nextKey = useRef(0);
  const row = (id = "", quantity = 1) => ({ key: nextKey.current++, id, quantity: String(quantity) });
  const [rows, setRows] = useState(() => item ? item.items.map(([id, quantity]) => row(id, quantity)) : [row(), row()]);
  const [total, setTotal] = useState(item?.total.toString() ?? "");
  const regular = kitRegularTotal(rows.flatMap((entry): [string, number][] => entry.id ? [[entry.id, Number(entry.quantity) || 0]] : []), product);
  const price = Number(total);
  const update = (key: number, change: Partial<{ id: string; quantity: string }>) =>
    setRows((current) => current.map((entry) => entry.key === key ? { ...entry, ...change } : entry));

  return <AdminForm section="kits" id={item?.id}>
    <label className="field">שם החבילה<input name="title" maxLength={80} defaultValue={item?.name} placeholder="למשל: חבילת חורף לצוות" required /></label>
    <fieldset className="admin-kit-items">
      <legend>מוצרים בחבילה</legend>
      {rows.map((entry, index) => <div className="admin-kit-row" key={entry.key}>
        <AdminProductField initialId={entry.id} name="kitProduct" label={`מוצר ${index + 1}`}
          unavailableReason={kitProductUnavailable} onSelection={(id) => update(entry.key, { id })} />
        <label className="field admin-kit-quantity">כמות
          <input name="kitQuantity" type="number" min={1} max={100} step={1} required value={entry.quantity}
            onChange={(event) => update(entry.key, { quantity: event.target.value })} />
        </label>
        {rows.length > 1 && <button type="button" className="btn btn-line admin-kit-remove" aria-label={`הסרת מוצר ${index + 1} מהחבילה`}
          onClick={() => setRows((current) => current.filter((other) => other.key !== entry.key))}><IconTrash />הסרה</button>}
      </div>)}
      {rows.length < 12 && <button type="button" className="btn btn-line" onClick={() => setRows((current) => [...current, row()])}>
        <IconPlus size={16} />הוספת מוצר לחבילה
      </button>}
    </fieldset>
    <label className="field">מחיר לכל החבילה (₪)
      <input name="total" type="number" min="0.01" max="100000" step="0.01" required value={total} onChange={(event) => setTotal(event.target.value)} />
      <small>{regular > 0 ? <>
        המחיר הרגיל של הפריטים: <bdi>{fmt(regular)}</bdi>
        {price > 0 && (price < regular ? <> · הלקוח חוסך <bdi>{fmt(regular - price)}</bdi></> : " · מחיר החבילה צריך להיות נמוך ממנו")}
      </> : "בחרו מוצרים כדי לראות את המחיר הרגיל שלהם."}</small>
    </label>
    <label className="admin-check"><span>הצגה באתר</span><input type="checkbox" name="active" defaultChecked={item?.active ?? true} /></label>
    <p className="admin-hint">בשמירה נוצר ב־Shopify מוצר חבילה במחיר הזה. הלקוח בוחר צבע ומידה לכל יחידה, והבחירות מופיעות בפרטי ההזמנה.</p>
  </AdminForm>;
}
