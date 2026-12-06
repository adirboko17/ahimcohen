"use client";

import { useState } from "react";
import { AdminForm, AdminProductField } from "@/components/AdminControls";
import { IconPlus, IconTrash } from "@/components/icons";
import { MAX_REWARD_TIERS, discountLabel, giftLabel, type CartRewards } from "@/lib/cart-rewards";

type DiscountRow = { id: string; threshold: string; amount: string };
type GiftRow = { id: string; threshold: string; kind: "shipping" | "product"; productId: string; title: string };

const value = (amount?: number) => amount === undefined ? "" : String(amount);

export function CartRewardsEditor({ rewards }: { rewards: CartRewards }) {
  const [unit, setUnit] = useState(rewards.discounts.unit);
  const [discounts, setDiscounts] = useState<DiscountRow[]>(() => {
    const tiers = [...rewards.discounts.tiers, ...(rewards.discounts.draftTiers ?? [])].sort((a, b) => a.threshold - b.threshold);
    return tiers.length ? tiers.map(tier => ({ id: tier.id, threshold: value(tier.threshold), amount: value(tier.amount) }))
      : [{ id: "first-discount", threshold: "299", amount: "30" }];
  });
  const [gifts, setGifts] = useState<GiftRow[]>(() => rewards.gifts.tiers.length
    ? rewards.gifts.tiers.map(gift => ({ id: gift.id, threshold: value(gift.threshold), kind: gift.kind, productId: gift.productId ?? "", title: gift.title }))
    : [{ id: "first-gift", threshold: "299", kind: "shipping", productId: "", title: "משלוח חינם" }]);
  const changeDiscount = (id: string, change: Partial<DiscountRow>) => setDiscounts(rows => rows.map(row => row.id === id ? { ...row, ...change } : row));
  const changeGift = (id: string, change: Partial<GiftRow>) => setGifts(rows => rows.map(row => row.id === id ? { ...row, ...change } : row));
  const hasShipping = gifts.some(gift => gift.kind === "shipping");

  return <AdminForm section="cart-rewards" endpoint="/admin/cart-rewards" returnTo="/admin?tab=cart-rewards" submitLabel="שמירה ופרסום ב־Shopify">
    <fieldset className="admin-panel cart-rewards-program">
      <legend>הנחה לפי גובה הסל</legend>
      <p className="admin-hint">הזינו את ההנחה הכוללת לכל מדרגה. האתר מוסיף לסל את הקופון של המדרגה הגבוהה ביותר שהלקוח הגיע אליה, גם במעבר לתשלום.</p>
      <label className="admin-check"><span>המבצע פעיל באתר ובקופה</span><input type="checkbox" name="discountsActive" defaultChecked={rewards.discounts.active} /></label>
      <label className="field">סוג ההנחה
        <select name="discountUnit" value={unit} onChange={event => setUnit(event.target.value === "percent" ? "percent" : "fixed")}>
          <option value="fixed">סכום קבוע בש״ח</option>
          <option value="percent">אחוז מסכום הסל</option>
        </select>
      </label>
      <ol className="cart-rewards-tiers">
        {discounts.map(row => <li key={row.id} className="cart-rewards-tier">
          <input type="hidden" name="discountRow" value={row.id} />
          <label className="field">בקנייה מעל (₪)
            <input name={`discountThreshold:${row.id}`} inputMode="decimal" dir="ltr" required value={row.threshold}
              onChange={event => changeDiscount(row.id, { threshold: event.target.value })} />
          </label>
          <label className="field">{unit === "percent" ? "הנחה (%)" : "הנחה (₪)"}
            <input name={`discountAmount:${row.id}`} inputMode="decimal" dir="ltr" required value={row.amount}
              onChange={event => changeDiscount(row.id, { amount: event.target.value })} />
          </label>
          <span className="cart-rewards-preview">{Number(row.amount) > 0 && Number(row.threshold) > 0
            ? `${discountLabel(unit, Number(row.amount))} מ־${Number(row.threshold).toLocaleString("he-IL")} ₪` : ""}
            {rewards.discounts.draftTiers?.some(tier => tier.id === row.id) && <small> · ממתינה להפעלה בקופה</small>}</span>
          <button type="button" className="btn btn-line" aria-label="הסרת המדרגה" onClick={() => setDiscounts(rows => rows.filter(item => item.id !== row.id))}><IconTrash /></button>
        </li>)}
      </ol>
      {discounts.length < MAX_REWARD_TIERS && <button type="button" className="btn btn-line cart-rewards-add"
        onClick={() => setDiscounts(rows => [...rows, { id: crypto.randomUUID(), threshold: "", amount: "" }])}><IconPlus size={16} />הוספת מדרגת הנחה</button>}
      <label className="admin-check"><span>משתלב עם קופוני מוצר מהאתר</span><input type="checkbox" name="combineWithCoupons" defaultChecked={rewards.discounts.combineWithCoupons} /></label>
      <p className="admin-hint">גובה הסל נמדד אחרי הנחות המוצרים. אפשר לשלב קופון מוצר שהוגדר לשילוב. מבין הנחות על ההזמנה כולה, הקופה בוחרת את ההנחה המשתלמת.</p>
    </fieldset>

    <fieldset className="admin-panel cart-rewards-program">
      <legend>מתנה בקנייה</legend>
      <p className="admin-hint">המתנות מצטברות: לקוח שעבר כמה מדרגות מקבל את כל המתנות שלהן. במוצר מתנה הלקוח בוחר צבע ומידה בתוך הסל, ומוצרי המתנה עצמם לא נספרים לסכום.</p>
      <label className="admin-check"><span>המבצע פעיל באתר ובקופה</span><input type="checkbox" name="giftsActive" defaultChecked={rewards.gifts.active} /></label>
      <ol className="cart-rewards-tiers">
        {gifts.map(row => <li key={row.id} className="cart-rewards-tier" data-kind={row.kind}>
          <input type="hidden" name="giftRow" value={row.id} />
          <label className="field">בקנייה מעל (₪)
            <input name={`giftThreshold:${row.id}`} inputMode="decimal" dir="ltr" required value={row.threshold}
              onChange={event => changeGift(row.id, { threshold: event.target.value })} />
          </label>
          <label className="field">המתנה
            <select name={`giftKind:${row.id}`} value={row.kind} onChange={event => changeGift(row.id, event.target.value === "shipping"
              ? { kind: "shipping", title: "משלוח חינם" } : { kind: "product", title: row.kind === "shipping" ? "" : row.title })}>
              <option value="shipping" disabled={hasShipping && row.kind !== "shipping"}>משלוח חינם</option>
              <option value="product">מוצר מתנה</option>
            </select>
          </label>
          {row.kind === "product" && <div className="cart-rewards-gift-product">
            <AdminProductField key={row.id} name={`giftProduct:${row.id}`} label="מוצר המתנה" initialId={row.productId} showSummary={false}
              onSelection={productId => changeGift(row.id, { productId })} />
          </div>}
          <label className="field">שם שיוצג ללקוח
            <input name={`giftTitle:${row.id}`} maxLength={60} value={row.title} placeholder={row.kind === "product" ? "למשל: כובע גרב" : "משלוח חינם"}
              onChange={event => changeGift(row.id, { title: event.target.value })} />
          </label>
          <span className="cart-rewards-preview">{Number(row.threshold) > 0 && (row.kind === "shipping" || row.title)
            ? `${giftLabel(row)} מ־${Number(row.threshold).toLocaleString("he-IL")} ₪` : ""}</span>
          <button type="button" className="btn btn-line" aria-label="הסרת המדרגה" onClick={() => setGifts(rows => rows.filter(item => item.id !== row.id))}><IconTrash /></button>
        </li>)}
      </ol>
      {gifts.length < MAX_REWARD_TIERS && <button type="button" className="btn btn-line cart-rewards-add"
        onClick={() => setGifts(rows => [...rows, { id: crypto.randomUUID(), threshold: "", kind: hasShipping ? "product" : "shipping", productId: "", title: hasShipping ? "" : "משלוח חינם" }])}>
        <IconPlus size={16} />הוספת מדרגת מתנה
      </button>}
      <p className="admin-hint">מוצרי מתנה ניתנים דרך סל האתר ומשתלבים עם הנחות על המוצרים שנרכשו. אפשר להוסיף מדרגות מתנה בלי לנצל מקומות במכסת ההנחות האוטומטיות של Shopify. מדרגת משלוח חינם משתמשת במקום אחד.</p>
    </fieldset>
  </AdminForm>;
}
