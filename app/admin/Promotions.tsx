import Link from "next/link";
import { randomUUID } from "node:crypto";
import { readAdminStore } from "@/lib/admin/storage";
import { InvalidPromotion, promotionCategories, readPromotionDraft, readPromotions } from "@/lib/admin/promotions";
import { InvalidSaleCampaign, readSaleCampaign } from "@/lib/admin/sale-campaigns";
import { PromotionActions, PromotionEditor } from "./PromotionEditor";

export async function Promotions({ create, editId, cursor }: { create: boolean; editId?: string; cursor?: string }) {
  if (create || editId) {
    const categories = await promotionCategories().catch(error => {
      console.error("Unable to load promotion categories", error);
      return [];
    });
    if (editId) {
      try {
        const draft = editId.startsWith("sale:") ? await readSaleCampaign(editId) : await readPromotionDraft(editId);
        return <PromotionEditor requestId="" draft={draft} categories={categories.map(({ value, label }) => ({ value, label }))} />;
      } catch (error) {
        console.error("Unable to open a promotion for editing", error);
        const message = error instanceof InvalidPromotion || error instanceof InvalidSaleCampaign
          ? error.message : "לא הצלחנו לטעון את המבצע.";
        return <p className="admin-feedback" role="alert">{message}</p>;
      }
    }
    return <>
      {!categories.length && <p className="admin-hint" role="status">לא נמצאו קטגוריות שמחוברות לאוספים ב־Shopify.</p>}
      <PromotionEditor requestId={randomUUID()} categories={categories.map(({ value, label }) => ({ value, label }))} />
    </>;
  }
  const store = await readAdminStore();
  const displayed = new Map((store.priceOffers ?? []).filter(offer => offer.active && offer.showPrice).map(offer => [offer.id, offer.label]));
  const onOffersPage = new Set((store.priceOffers ?? []).filter(offer => offer.active && offer.showOnOffers).map(offer => offer.id));
  const campaigns = cursor ? [] : store.saleCampaigns ?? [];
  let rows: Awaited<ReturnType<typeof readPromotions>>["rows"] = [];
  let next: string | null = null;
  let loadError = false;
  try {
    const loaded = await readPromotions(cursor);
    rows = loaded.rows;
    next = loaded.next;
  } catch (error) {
    console.error("Unable to load Shopify promotions", error);
    loadError = true;
    if (!campaigns.length) return <p className="admin-feedback" role="alert">לא הצלחנו לטעון את המבצעים מ־Shopify. בדקו את הרשאות ההנחות ונסו שוב.</p>;
  }
  try {
    const saleLabel = (amount: number, unit: "percent" | "fixed", scope: string) =>
      `${amount}${unit === "percent" ? "%" : " ₪ ליחידה"} · ${scope === "all" ? "כל האתר" : scope === "product" ? "מוצר אחד" : "קטגוריה"}`;
    return <section className="admin-records" aria-labelledby="promotion-list-title">
      <h2 id="promotion-list-title">מבצעים וקופונים שנוצרו</h2>
      {rows.length || campaigns.length ? <ul className="admin-panel admin-record-list">
        {campaigns.map(campaign => <li className="admin-record admin-coupon" key={campaign.id}>
          <div className="admin-record-main">
            <div className="admin-record-title">
              <strong>{campaign.title}</strong>
              <small>מחירי מבצע · {saleLabel(campaign.amount, campaign.unit, campaign.scope)}</small>
              {campaign.label && <small>תווית: {campaign.label}</small>}
              {campaign.showOnOffers === true && <small>מוצג בעמוד המבצעים</small>}
            </div>
            <span className="admin-status" data-active="true">פעיל</span>
          </div>
          {campaign.productEditor ? <Link className="btn btn-line" prefetch={false} href={`/admin?tab=edit-product&product=${encodeURIComponent(campaign.productId)}`}>עריכה</Link>
            : <PromotionActions id={campaign.id} title={campaign.title} canRefreshCategory={false} canEnd={false} />}
        </li>)}
        {rows.map(row => <li className="admin-record admin-coupon" key={row.id}>
          <div className="admin-record-main">
            <div className="admin-record-title">
              <strong>{row.title}</strong>
              <small>{row.code ? <>קופון <bdi dir="ltr">{row.code}</bdi></> : "הנחה אוטומטית"}</small>
              {displayed.has(row.id) && <small>מוצג בעמודי מוצר{displayed.get(row.id) ? ` · ${displayed.get(row.id)}` : ""}</small>}
              {onOffersPage.has(row.id) && <small>מוצג בעמוד המבצעים</small>}
              {row.description && <small>{row.description}</small>}
              {row.excludeBundles && <small>מחריג באנדלים ומארזי כמות</small>}
              {row.excludeSale && <small>מחריג פריטים במחיר מבצע</small>}
            </div>
            <span className="admin-status" data-active={row.status === "ACTIVE"}>
              {row.status === "ACTIVE" ? "פעיל" : row.status === "SCHEDULED" ? "מתוזמן" : "הסתיים"}
            </span>
          </div>
          <PromotionActions id={row.id} title={row.title} canRefreshCategory={row.canRefreshCategory && row.status !== "EXPIRED"} canEnd={row.status !== "EXPIRED"} />
        </li>)}
      </ul> : <p className="admin-panel admin-empty">עוד לא נוצרו מבצעים.</p>}
      {loadError && <p className="admin-feedback" role="alert">לא הצלחנו לטעון את הקופונים מ־Shopify. מחירי המבצע שנשמרו מוצגים למטה.</p>}
      {(cursor || next) && <div className="admin-row-actions">
        {cursor && <Link className="btn btn-line" href="/admin?tab=promotions" prefetch={false}>המבצעים האחרונים</Link>}
        {next && <Link className="btn btn-line" href={`/admin?tab=promotions&cursor=${encodeURIComponent(next)}`} prefetch={false}>מבצעים נוספים</Link>}
      </div>}
    </section>;
  } catch (error) {
    console.error("Unable to render promotions", error);
    return <p className="admin-feedback" role="alert">לא הצלחנו לטעון את המבצעים.</p>;
  }
}
