"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AdminForm, AdminProductField, sendAdminCommand } from "@/components/AdminControls";

const endpoint = "/admin/promotions";

export function PromotionEditor({ categories, requestId }: { categories: { value: string; label: string }[]; requestId: string }) {
  const [method, setMethod] = useState("code");
  const [scope, setScope] = useState("all");
  const [unit, setUnit] = useState("percent");
  const [excludeBundles, setExcludeBundles] = useState(false);
  const [excludeSale, setExcludeSale] = useState(false);
  return <section className="admin-panel admin-editor">
    <AdminForm section="promotions" operation="create" endpoint={endpoint} submitLabel="הפעלת המבצע">
      <input type="hidden" name="requestId" value={requestId} />
      <label className="field">שם המבצע<input name="title" maxLength={100} required /></label>
      <div className="admin-field-pair">
        <label className="field">סוג המבצע<select name="method" value={method} onChange={event => setMethod(event.target.value)}>
          <option value="code">קוד קופון</option>
          <option value="automatic">הנחה אוטומטית</option>
        </select></label>
        {method === "code" && <label className="field">קוד שהלקוח מזין בקופה<input name="code" dir="ltr" autoComplete="off"
          minLength={2} maxLength={50} pattern="[A-Za-z0-9_\-]{2,50}" required /></label>}
      </div>
      <div className="admin-field-pair">
        <label className="field">סוג ההנחה<select name="unit" value={unit} onChange={event => setUnit(event.target.value)}>
          <option value="percent">אחוז הנחה</option>
          <option value="fixed">סכום קבוע ליחידה</option>
        </select></label>
        <label className="field">{unit === "percent" ? "אחוז הנחה (%)" : "סכום הנחה ליחידה (₪)"}
          <input name="amount" type="number" dir="ltr" min="0.01" max={unit === "percent" ? "100" : "99999999.99"} step="0.01" required />
        </label>
      </div>
      <label className="field">המבצע חל על<select name="scope" value={scope} onChange={event => setScope(event.target.value)}>
        <option value="all">כל האתר</option>
        <option value="product">מוצר אחד</option>
        <option value="category" disabled={!categories.length}>קטגוריה או תת־קטגוריה</option>
      </select></label>
      {scope === "product" && <AdminProductField />}
      {scope === "category" && <label className="field">קטגוריה<select name="category" defaultValue="" required>
        <option value="" disabled>בחרו קטגוריה</option>
        {categories.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
      </select></label>}
      <fieldset className="admin-promotion-exclusions">
        <legend>החרגות</legend>
        <label className="admin-check">לא חל על באנדלים ומארזי כמות<input type="checkbox" name="excludeBundles"
          checked={excludeBundles} onChange={event => setExcludeBundles(event.target.checked)} /></label>
        <label className="admin-check">לא חל על פריטים שמחירם כבר במבצע<input type="checkbox" name="excludeSale"
          checked={excludeSale} onChange={event => setExcludeSale(event.target.checked)} /></label>
        <p className="admin-hint">בסל מעורב ההנחה תחול על הפריטים שעומדים בתנאי המבצע.</p>
        {(excludeBundles || excludeSale) && <p className="admin-hint">מבצע עם החרגות יופעל כדקה לאחר השמירה, כדי לתת ל־Shopify זמן לעדכן את הזכאות.</p>}
        {scope === "category" && (excludeBundles || excludeSale) && <p className="admin-hint">
          אם הרכב הקטגוריה משתנה בזמן המבצע, בחרו ״רענון מוצרי קטגוריה״ ברשימת המבצעים.
        </p>}
      </fieldset>
    </AdminForm>
  </section>;
}

export function PromotionActions({ id, title, canRefreshCategory }: { id: string; title: string; canRefreshCategory: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState<"end" | "refresh-category" | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string }>();
  const act = async (operation: "end" | "refresh-category") => {
    if (pending || (operation === "end" && !window.confirm(`לסיים את המבצע ״${title}״ עכשיו?`))) return;
    const data = new FormData();
    data.set("operation", operation);
    data.set("id", id);
    setPending(operation);
    setFeedback(undefined);
    try {
      const result = await sendAdminCommand(data, endpoint);
      setFeedback(result);
      if (result.ok && operation === "end") router.refresh();
    } catch {
      setFeedback({ ok: false, message: "עדכון המבצע נכשל. נסו שוב." });
    } finally {
      setPending(null);
    }
  };
  return <div className="admin-row-remove">
    <div className="admin-row-actions">
      {canRefreshCategory && <button className="btn btn-line" type="button" disabled={!!pending} onClick={() => void act("refresh-category")}>
        {pending === "refresh-category" ? "מרעננים מוצרים…" : "רענון מוצרי קטגוריה"}
      </button>}
      <button className="btn btn-line" type="button" disabled={!!pending} onClick={() => void act("end")}>
        {pending === "end" ? "מעדכנים…" : "סיום מבצע"}
      </button>
    </div>
    {feedback?.message && <p className="admin-feedback" data-ok={feedback.ok} role={feedback.ok ? "status" : "alert"}>{feedback.message}</p>}
  </div>;
}
