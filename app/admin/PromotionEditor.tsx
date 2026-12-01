"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AdminForm, AdminProductField, sendAdminCommand } from "@/components/AdminControls";
import { IconPencil, IconTrash } from "@/components/icons";

const endpoint = "/admin/promotions";

type PromotionDraft = {
  id: string; title: string; method: "code" | "automatic" | "sale"; code: string; unit: "percent" | "fixed"; amount: string;
  scope: "all" | "product" | "category"; productId: string; category: string;
  excludeBundles: boolean; excludeSale: boolean; ended: boolean; showPrice: boolean; showOnOffers: boolean; label: string;
};

export function PromotionEditor({ categories, requestId, draft }: {
  categories: { value: string; label: string }[]; requestId: string; draft?: PromotionDraft;
}) {
  const [method, setMethod] = useState(draft?.method ?? "code");
  const [scope, setScope] = useState(draft?.scope ?? "all");
  const [category, setCategory] = useState(draft?.category ?? "");
  const [unit, setUnit] = useState(draft?.unit ?? "percent");
  const [excludeBundles, setExcludeBundles] = useState(draft?.excludeBundles ?? false);
  const [excludeSale, setExcludeSale] = useState(draft?.excludeSale ?? false);
  const [showOnProducts, setShowOnProducts] = useState(draft?.showPrice ?? false);
  const [showOnOffers, setShowOnOffers] = useState(draft?.showOnOffers ?? false);
  const [showLabel, setShowLabel] = useState(!!draft?.label);
  const sale = method === "sale";
  return <section className="admin-panel admin-editor">
    <AdminForm section="promotions" id={draft?.id} operation={draft ? "update" : "create"} endpoint={endpoint}
      submitLabel={sale ? (draft ? "עדכון מחירי המבצע" : "החלת מחירי המבצע") : draft ? "שמירת שינויים" : "הפעלת המבצע"}>
      {!draft && <input type="hidden" name="requestId" value={requestId} />}
      {draft && <input type="hidden" name="method" value={method} />}
      <label className="field">שם המבצע<input name="title" maxLength={100} defaultValue={draft?.title} required /></label>
      <div className="admin-field-pair">
        <label className="field">סוג המבצע<select name={draft ? undefined : "method"} value={method} disabled={!!draft} onChange={event => setMethod(event.target.value as PromotionDraft["method"])}>
          <option value="code">קוד קופון</option>
          <option value="automatic">הנחה אוטומטית</option>
          <option value="sale">מחירי מבצע</option>
        </select></label>
        {method === "code" && <label className="field">קוד שהלקוח מזין בקופה<input name="code" dir="ltr" autoComplete="off"
          minLength={2} maxLength={50} pattern="[A-Za-z0-9_\-]{2,50}" defaultValue={draft?.code} required /></label>}
      </div>
      {draft && <p className="admin-hint">סוג המבצע נקבע ביצירה.</p>}
      {draft?.ended && <p className="admin-hint">המבצע הסתיים. השמירה מעדכנת את הפרטים ואינה מפעילה אותו מחדש.</p>}
      <div className="admin-field-pair">
        <label className="field">סוג ההנחה<select name="unit" value={unit} onChange={event => setUnit(event.target.value as PromotionDraft["unit"])}>
          <option value="percent">אחוז הנחה</option>
          <option value="fixed">סכום קבוע ליחידה</option>
        </select></label>
        <label className="field">{unit === "percent" ? "אחוז הנחה (%)" : "סכום הנחה ליחידה (₪)"}
          <input name="amount" type="number" dir="ltr" min="0.01" max={unit === "percent" ? "100" : "99999999.99"} step="0.01" defaultValue={draft?.amount} required />
        </label>
      </div>
      <label className="field">המבצע חל על<select name="scope" value={scope} onChange={event => setScope(event.target.value as PromotionDraft["scope"])}>
        <option value="all">כל האתר</option>
        <option value="product">מוצר אחד</option>
        <option value="category" disabled={!categories.length}>קטגוריה או תת־קטגוריה</option>
      </select></label>
      {scope === "product" && <AdminProductField initialId={draft?.productId ?? ""} />}
      {scope === "category" && <label className="field">קטגוריה<select name="category" value={category} onChange={event => setCategory(event.target.value)} required>
        <option value="" disabled>בחרו קטגוריה</option>
        {categories.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
      </select></label>}
      {sale ? <fieldset className="admin-promotion-exclusions">
        <legend>תווית ומחיר</legend>
        <p className="admin-hint">המחיר הרגיל נשמר כמחיר שלפני המבצע, והמחיר באתר ובקופה יורד לפי ההנחה. מחיקה משחזרת את המחירים הקודמים. העדכון מופיע באתר אחרי רענון הקטלוג, בדרך כלל בתוך דקה. אם יש מבצעים שמחריגים פריטים במחיר מבצע, עדכון כל האתר יכול לקחת כמה דקות.</p>
        <label className="admin-check">הוספת תווית למוצרים<input type="checkbox" name="showLabel" checked={showLabel} onChange={event => setShowLabel(event.target.checked)} /></label>
        {showLabel && <label className="field">טקסט התווית<input name="offerLabel" maxLength={60} defaultValue={draft?.label} required /></label>}
      </fieldset> : <fieldset className="admin-promotion-exclusions">
        <legend>החרגות</legend>
        <label className="admin-check">לא חל על באנדלים ומארזי כמות<input type="checkbox" name="excludeBundles"
          checked={excludeBundles} onChange={event => setExcludeBundles(event.target.checked)} /></label>
        <label className="admin-check">לא חל על פריטים שמחירם כבר במבצע<input type="checkbox" name="excludeSale"
          checked={excludeSale} onChange={event => setExcludeSale(event.target.checked)} /></label>
        <p className="admin-hint">בסל מעורב ההנחה תחול על הפריטים שעומדים בתנאי המבצע.</p>
        <p className="admin-hint">הנחה על כל האתר לא חלה על מוצר שכבר יש לו הנחה אוטומטית משלו, כדי שההנחה של המוצר לא תתחלף בהנחה הכללית.</p>
        {(excludeBundles || excludeSale || scope === "all") && <p className="admin-hint">{draft
          ? "שינוי החרגות, שינוי הפריטים, או שמירה של הנחה על כל האתר עוצרים את המבצע לכדקה, עד ש־Shopify מסיימת לעדכן את הזכאות."
          : "מבצע עם החרגות, וגם הנחה על כל האתר, יופעלו כדקה לאחר השמירה, כדי לתת ל־Shopify זמן לעדכן את הזכאות."}</p>}
        {scope === "category" && (excludeBundles || excludeSale) && <p className="admin-hint">
          אם הרכב הקטגוריה משתנה בזמן המבצע, בחרו ״רענון מוצרי קטגוריה״ ברשימת המבצעים.
        </p>}
      </fieldset>}
      {!sale && <fieldset className="admin-promotion-exclusions">
        <legend>תצוגה בעמודי מוצר</legend>
        <label className="admin-check">הצגת המחיר אחרי ההנחה, בלי לשנות את מחיר המבצע השמור במוצר
          <input type="checkbox" name="showOnProducts" checked={showOnProducts} onChange={event => setShowOnProducts(event.target.checked)} /></label>
        {showOnProducts && <label className="field">טקסט התווית<input name="offerLabel" maxLength={60} defaultValue={draft?.label} required /></label>}
        {showOnProducts && <p className="admin-hint">המחיר יוצג כמו מחיר מבצע בעמודי המוצר וברשימות. בקופון הלקוח עדיין מזין את הקוד בקופה. הנחה אוטומטית חלה גם בקופה.</p>}
      </fieldset>}
      <fieldset className="admin-promotion-exclusions">
        <legend>עמוד המבצעים</legend>
        <label className="admin-check">הצגה בעמוד המבצעים
          <input type="checkbox" name="showOnOffers" checked={showOnOffers} onChange={event => setShowOnOffers(event.target.checked)} /></label>
        <p className="admin-hint">כשהאפשרות דולקת, המוצרים של המבצע מופיעים בעמוד «המבצעים שלנו». בקופון המחיר שם הוא אחרי ההנחה, והלקוח עדיין מזין את הקוד בקופה. הנחה על כל האתר מציגה את כל המוצרים הזכאים.</p>
      </fieldset>
    </AdminForm>
  </section>;
}

export function PromotionActions({ id, title, canRefreshCategory, canEnd }: {
  id: string; title: string; canRefreshCategory: boolean; canEnd: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<"end" | "refresh-category" | "delete" | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string }>();
  const act = async (operation: "end" | "refresh-category" | "delete") => {
    if (pending) return;
    if (operation === "end" && !window.confirm(`לסיים את המבצע ״${title}״ עכשיו?`)) return;
    if (operation === "delete" && !window.confirm(id.startsWith("sale:")
      ? `למחוק את ״${title}״ ולשחזר את המחירים שהיו לפני מחירי המבצע?`
      : `למחוק את ״${title}״? אי אפשר לשחזר את המבצע אחרי המחיקה.`)) return;
    const data = new FormData();
    data.set("operation", operation);
    data.set("id", id);
    setPending(operation);
    setFeedback(undefined);
    try {
      const result = await sendAdminCommand(data, endpoint);
      setFeedback(result);
      if (result.ok && operation !== "refresh-category") router.refresh();
    } catch {
      setFeedback({ ok: false, message: operation === "delete" ? "מחיקת המבצע נכשלה. נסו שוב." : "עדכון המבצע נכשל. נסו שוב." });
    } finally {
      setPending(null);
    }
  };
  return <div className="admin-row-remove">
    <div className="admin-row-actions">
      <Link className="btn btn-line admin-promotion-edit" href={`/admin?tab=promotions&edit=${encodeURIComponent(id)}`} prefetch={false} aria-label={`עריכת ${title}`}>
        <IconPencil />עריכה
      </Link>
      <button className="btn btn-line admin-coupon-delete" type="button" disabled={!!pending} onClick={() => void act("delete")} aria-label={`מחיקת ${title}`}>
        <IconTrash />{pending === "delete" ? "מוחקים…" : "מחיקה"}
      </button>
      {canRefreshCategory && <button className="btn btn-line" type="button" disabled={!!pending} onClick={() => void act("refresh-category")}>
        {pending === "refresh-category" ? "מרעננים מוצרים…" : "רענון מוצרי קטגוריה"}
      </button>}
      {canEnd && <button className="btn btn-line" type="button" disabled={!!pending} onClick={() => void act("end")}>
        {pending === "end" ? "מעדכנים…" : "סיום מבצע"}
      </button>}
    </div>
    {feedback?.message && <p className="admin-feedback" data-ok={feedback.ok} role={feedback.ok ? "status" : "alert"}>{feedback.message}</p>}
  </div>;
}
