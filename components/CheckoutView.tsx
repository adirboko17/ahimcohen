"use client";

import Link from "next/link";
import { useState } from "react";
import { useCatalog } from "@/lib/catalog-context";
import { fmt } from "@/lib/pricing";
import { useStore } from "@/lib/store";
import { CartContents } from "./CartContents";
import { CartPriceUpdate } from "./CartPriceUpdate";
import { CartRewardsBar } from "./CartRewardsBar";
import { CartRewardSuggestions, useCartSuggestionSelection } from "./CartRewardSuggestions";
import { CheckoutButton } from "./CheckoutButton";

export function CheckoutView() {
  const { cart, cartRestored, pricing: math, cartQuote } = useStore();
  const { categories } = useCatalog();
  const [paying, setPaying] = useState(false);
  const suggestionSelection = useCartSuggestionSelection();
  const choosingSuggestion = suggestionSelection.pending.length > 0;
  const savings = (cartQuote.quote ?? cartQuote.previousQuote)?.savings ?? 0;

  if (cart.length === 0 && !cartRestored) {
    return <main className="wrap-s" style={{ padding: "64px 0" }} aria-busy="true">
      <p className="muted" role="status" style={{ fontSize: 17 }}>טוענים את הסל…</p>
    </main>;
  }

  if (cart.length === 0 && !choosingSuggestion) {
    return (
      <main className="wrap-s" style={{ padding: "64px 0" }}>
        <h1 className="k page-title">הסל ריק</h1>
        <p className="muted" style={{ fontSize: 17, margin: "16px 0 24px" }}>אין מה לשלם עליו עדיין.</p>
        <Link href={categories[0] ? "/c/" + categories[0].id : "/"} className="btn" style={{ height: 56, padding: "0 24px" }}>להתחיל לקנות</Link>
      </main>
    );
  }

  return (
    <main className="wrap-s" style={{ padding: "clamp(20px, 4vw, 48px) clamp(16px, 4vw, 40px) 64px" }}>
      <div className="checkout-grid">
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <h1 className="k page-title">לפני התשלום</h1>
          <p style={{ margin: 0, fontSize: 17, lineHeight: 1.6 }}>
            בדקו את הפריטים בהזמנה. אפשר לשנות צבע, מידה וכמות לפני המעבר לתשלום.
          </p>
          <p className="muted" style={{ margin: 0, fontSize: 16, lineHeight: 1.6 }}>
            הכתובת, המשלוח ואמצעי התשלום ייבחרו בקופה המאובטחת של Shopify. אפשר להזין שם גם קוד קופון.
          </p>
          <p className="policy-note">פרטי הקשר, המשלוח והתשלום דרושים לטיפול ברכישה. <a href="/info/terms">תקנון הרכישה והביטולים</a> · <a href="/info/privacy">מדיניות הפרטיות וזכויותיכם</a></p>
          {choosingSuggestion && <p className="muted" role="status">בחרו אפשרות למוצרים שממתינים לבחירה או הסירו אותם כדי להמשיך לתשלום.</p>}
          <CheckoutButton onPendingChange={setPaying} disabled={choosingSuggestion} />
        </div>
        <aside className="aside-box">
          <span style={{ fontSize: 17, fontWeight: 800 }}>סיכום הזמנה · {math.count === 1 ? "פריט אחד" : math.count + " פריטים"}</span>
          <CartRewardsBar />
          <CartContents disabled={paying} />
          <CartRewardSuggestions disabled={paying} {...suggestionSelection} />
          <div style={{ borderTop: "1px solid #D6D6D1", paddingTop: 14, display: "flex", flexDirection: "column", gap: 8, fontSize: 15 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}><span>לפני הנחות</span><span>{cartQuote.error ? "-" : fmt(math.regular)}</span></div>
            {savings > 0 && (
              <div className="cart-checkout-savings" aria-busy={cartQuote.pending || undefined} data-updating={cartQuote.pending || undefined}
                style={{ display: "flex", justifyContent: "space-between", fontWeight: 800 }}>
                <span style={{ background: "#FFD100", padding: "0 6px" }}>הנחות</span>
                <span dir="ltr">-{fmt(savings)}</span>
              </div>
            )}
            <div style={{ display: "flex", justifyContent: "space-between" }}><span>משלוח</span><span>יחושב בקופה</span></div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 20, fontWeight: 800, borderTop: "2px solid #111", paddingTop: 12, marginTop: 4 }}>
              <span className="cart-total-caption">סה״כ מוצרים <CartPriceUpdate pending={cartQuote.pending} /></span>
              <span aria-live="polite" aria-busy={cartQuote.pending || undefined} data-estimated={cartQuote.pending || undefined}>
                {cartQuote.error ? "-" : fmt(math.total)}
              </span>
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
}
