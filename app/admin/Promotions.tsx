import Link from "next/link";
import { randomUUID } from "node:crypto";
import { promotionCategories, readPromotions } from "@/lib/admin/promotions";
import { PromotionActions, PromotionEditor } from "./PromotionEditor";

export async function Promotions({ create, cursor }: { create: boolean; cursor?: string }) {
  if (create) {
    const categories = await promotionCategories().catch(error => {
      console.error("Unable to load promotion categories", error);
      return [];
    });
    return <>
      {!categories.length && <p className="admin-hint" role="status">לא נמצאו קטגוריות שמחוברות לאוספים ב־Shopify.</p>}
      <PromotionEditor requestId={randomUUID()} categories={categories.map(({ value, label }) => ({ value, label }))} />
    </>;
  }
  try {
    const { rows, next } = await readPromotions(cursor);
    return <section className="admin-records" aria-labelledby="promotion-list-title">
      <h2 id="promotion-list-title">מבצעים וקופונים שנוצרו</h2>
      {rows.length ? <ul className="admin-panel admin-record-list">
        {rows.map(row => <li className="admin-record" key={row.id}>
          <div className="admin-record-main">
            <div className="admin-record-title">
              <strong>{row.title}</strong>
              <small>{row.code ? <>קופון <bdi dir="ltr">{row.code}</bdi></> : "הנחה אוטומטית"}</small>
              {row.description && <small>{row.description}</small>}
              {row.excludeBundles && <small>מחריג באנדלים ומארזי כמות</small>}
              {row.excludeSale && <small>מחריג פריטים במחיר מבצע</small>}
            </div>
            <span className="admin-status" data-active={row.status === "ACTIVE"}>
              {row.status === "ACTIVE" ? "פעיל" : row.status === "SCHEDULED" ? "מתוזמן" : "הסתיים"}
            </span>
          </div>
          {row.status !== "EXPIRED" && <PromotionActions id={row.id} title={row.title} canRefreshCategory={row.canRefreshCategory} />}
        </li>)}
      </ul> : <p className="admin-panel admin-empty">עוד לא נוצרו מבצעים.</p>}
      {(cursor || next) && <div className="admin-row-actions">
        {cursor && <Link className="btn btn-line" href="/admin?tab=promotions" prefetch={false}>המבצעים האחרונים</Link>}
        {next && <Link className="btn btn-line" href={`/admin?tab=promotions&cursor=${encodeURIComponent(next)}`} prefetch={false}>מבצעים נוספים</Link>}
      </div>}
    </section>;
  } catch (error) {
    console.error("Unable to load Shopify promotions", error);
    return <p className="admin-feedback" role="alert">לא הצלחנו לטעון את המבצעים מ־Shopify. בדקו את הרשאות ההנחות ונסו שוב.</p>;
  }
}
