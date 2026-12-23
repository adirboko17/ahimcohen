"use client";

import { useEffect, useState } from "react";
import { AdminForm, AdminProductField, sendAdminCommand } from "@/components/AdminControls";
import { ProductVariationEditor } from "./ProductVariationEditor";
import type { readEditableProduct } from "@/lib/admin/edit-product";
import type { readProductDiscount } from "@/lib/admin/promotions";

type Product = Awaited<ReturnType<typeof readEditableProduct>>;
const endpoint = "/admin/products/edit";

export function ExistingProductEditor({ initialId }: { initialId?: string }) {
  const [handle, setHandle] = useState(initialId ?? "");
  const [picker, setPicker] = useState(0);
  const [notice, setNotice] = useState("");
  return <div className="admin-records">
    {notice && <p className="admin-feedback" data-ok="true" role="status">{notice}</p>}
    <section className="admin-panel admin-editor admin-form">
      <div className="admin-fields">
        <AdminProductField key={picker} initialId={handle} onSelection={id => { setNotice(""); setHandle(id); }} />
      </div>
    </section>
    {handle && <ProductEditor key={handle} handle={handle} onDeleted={message => { setHandle(""); setPicker(current => current + 1); setNotice(message); }} />}
  </div>;
}

function ProductEditor({ handle, onDeleted }: { handle: string; onDeleted: (message: string) => void }) {
  const [product, setProduct] = useState<Product>();
  const [variantId, setVariantId] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const reload = () => {
    setError("");
    setRevision(current => current + 1);
  };

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`${endpoint}?handle=${encodeURIComponent(handle)}`, { signal: controller.signal });
        const data = await response.json() as { message?: string; product?: Product };
        if (controller.signal.aborted) return;
        if (!response.ok || !data.product) throw new Error(data.message || "טעינת המוצר נכשלה.");
        setProduct(data.product);
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "טעינת המוצר נכשלה.");
      }
    }
    void load();
    return () => controller.abort();
  }, [handle, revision]);

  if (error) return <div className="admin-panel admin-editor">
    <div className="admin-fields">
      <p className="admin-feedback" role="alert">{error}</p>
      <div><button className="btn btn-line" type="button" onClick={reload}>ניסיון נוסף</button></div>
    </div>
  </div>;
  if (!product) return <p className="admin-hint" role="status">טוענים פרטי מוצר…</p>;
  const variant = product.variants.find(variant => variant.id === variantId) ?? product.variants[0];
  const sale = variant?.compareAtPrice != null && Number(variant.compareAtPrice) > Number(variant.price) ? variant.price : "";
  const regular = sale ? variant?.compareAtPrice : variant?.price;
  const identity = <><input type="hidden" name="handle" value={handle} /><input type="hidden" name="productId" value={product.id} /></>;
  return <>
    <section className="admin-panel admin-editor" aria-labelledby="product-details-title">
      <header className="admin-bundle-editor-header">
        <h2 id="product-details-title">פרטי המוצר</h2>
        <DeleteProductButton productId={product.id} title={product.title} handle={handle} onDeleted={onDeleted} />
      </header>
      <AdminForm section="edit-product" operation="details" endpoint={endpoint} onSaved={reload} submitLabel="שמירת פרטי מוצר">
        {identity}
        <input type="hidden" name="originalTitle" value={product.title} />
        <input type="hidden" name="originalDescription" value={product.description} />
        <label className="field">שם המוצר<input name="title" defaultValue={product.title} maxLength={255} required /></label>
        <label className="field">תיאור<textarea name="description" defaultValue={product.description} rows={6} maxLength={20000} /></label>
      </AdminForm>
    </section>
    {variant && <section className="admin-panel admin-editor" aria-labelledby="product-price-title">
      <header className="admin-bundle-editor-header"><h2 id="product-price-title">מחיר ומק״ט</h2></header>
      <AdminForm key={JSON.stringify([variant.id, regular, sale])} section="edit-product" operation="variant" endpoint={endpoint} onSaved={reload}
        onPendingChange={setSaving} submitLabel="שמירת מחיר ומק״ט">
        {identity}
        <input type="hidden" name="variantId" value={variant.id} />
        <input type="hidden" name="originalSku" value={variant.sku ?? ""} />
        <input type="hidden" name="originalPrices" value={JSON.stringify([Number(regular), sale ? Number(sale) : null])} />
        {product.variants.length > 1 && <label className="field">וריאציה<select value={variant.id} disabled={saving} onChange={event => setVariantId(event.target.value)}>
          {product.variants.map(row => <option key={row.id} value={row.id}>{row.sku ? `${row.title} · ${row.sku}` : row.title}</option>)}
        </select></label>}
        <div className="admin-field-pair">
          <label className="field">מחיר רגיל (₪)<input type="number" dir="ltr" name="regular" min="0" max="99999999.99"
            step="0.01" defaultValue={regular ?? ""} required /></label>
          <label className="field">מחיר מבצע (₪)<input type="number" dir="ltr" name="sale" min="0" max="99999999.99"
            step="0.01" defaultValue={sale} placeholder="ללא מחיר מבצע" /></label>
        </div>
        {product.variants.length > 1 && <label className="admin-check">החלת המחירים על כל הווריאציות<input type="checkbox" name="allPrices" /></label>}
        <label className="field">{product.variants.length > 1 ? "מק״ט של הווריאציה שנבחרה" : "מק״ט"}
          <input name="sku" dir="auto" maxLength={255} defaultValue={variant.sku ?? ""} />
        </label>
      </AdminForm>
      {saving && <p className="admin-hint" role="status">שמירת מחיר מבצע עשויה לקחת כדקה עד ש־Shopify מעדכנת את הזכאות להנחות.</p>}
    </section>}
    <ProductDiscountEditor handle={handle} onSaved={reload} />
    <ProductVariationEditor product={product} handle={handle} onSaved={reload} />
  </>;
}

type Discount = Awaited<ReturnType<typeof readProductDiscount>>;
const discountEndpoint = "/admin/products/discount";

function discountText(value: { unit: "percent" | "fixed"; amount: string } | null) {
  if (!value?.amount) return "";
  return value.unit === "percent" ? `${value.amount}%` : `${value.amount} ₪ ליחידה`;
}

function ProductDiscountEditor({ handle, onSaved }: { handle: string; onSaved: () => void }) {
  const [discount, setDiscount] = useState<Discount>();
  const [mode, setMode] = useState<Discount["mode"]>("site");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`${discountEndpoint}?handle=${encodeURIComponent(handle)}`, { signal: controller.signal });
        const data = await response.json() as { message?: string; discount?: Discount };
        if (controller.signal.aborted) return;
        if (!response.ok || !data.discount) throw new Error(data.message || "טעינת ההנחה נכשלה.");
        setDiscount(data.discount);
        setMode(data.discount.mode);
        setError("");
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "טעינת ההנחה נכשלה.");
      }
    }
    void load();
    return () => controller.abort();
  }, [handle, revision]);

  const reload = () => setRevision(current => current + 1);
  const title = <header className="admin-bundle-editor-header"><h2 id="product-discount-title">הנחה על המוצר</h2></header>;
  if (error) return <section className="admin-panel admin-editor" aria-labelledby="product-discount-title">
    {title}
    <div className="admin-fields">
      <p className="admin-feedback" role="alert">{error}</p>
      <div><button className="btn btn-line" type="button" onClick={reload}>ניסיון נוסף</button></div>
    </div>
  </section>;
  if (!discount) return <p className="admin-hint" role="status">טוענים את ההנחה של המוצר…</p>;
  const site = discountText(discount.siteWide);
  const custom = discount.custom?.unit === "percent" ? discount.custom.amount : "";
  const current = discount.mode === "custom" ? `הנחה מיוחדת של ${discountText(discount.custom)}`
    : discount.mode === "none" ? "ללא הנחה" : site ? `${site} מההנחה הכללית` : "אין כרגע הנחה כללית פעילה";
  return <section className="admin-panel admin-editor" aria-labelledby="product-discount-title">
    {title}
    <AdminForm key={revision} section="edit-product" operation="discount" endpoint={discountEndpoint} onSaved={() => { reload(); onSaved(); }} submitLabel="שמירת ההנחה">
      <input type="hidden" name="handle" value={handle} />
      <p className="admin-hint">
        {discount.siteWide ? `ההנחה הכללית באתר: ${discount.siteWide.title} (${site}).` : "אין כרגע הנחה אוטומטית פעילה על כל האתר."}
        {" "}ההנחה על המוצר עכשיו: <strong>{current}</strong>
      </p>
      <label className="field">איזו הנחה תחול על המוצר<select name="mode" value={mode} onChange={event => setMode(event.target.value as Discount["mode"])}>
        <option value="site">{site ? `משתתף בהנחה הכללית (${site})` : "משתתף בהנחה הכללית"}</option>
        <option value="none">ללא הנחה</option>
        <option value="custom">הנחה מיוחדת במקום ההנחה הכללית</option>
      </select></label>
      {mode === "custom" && <div className="admin-field-pair">
        <label className="field">אחוז הנחה<input type="number" dir="ltr" name="amount" min="0.01" max="100" step="0.01"
          defaultValue={custom} required /></label>
        <label className="field">טקסט התווית<input name="label" maxLength={60} defaultValue={discount.custom?.label}
          placeholder="לדוגמה: 25% הנחה" /></label>
      </div>}
      {mode === "none" && discount.siteWide && !discount.siteWide.exclusions && <p className="admin-feedback" role="alert">
        ההנחה הכללית נוצרה לפני שהיה אפשר להוציא ממנה מוצרים. פתחו אותה במסך המבצעים ושמרו אותה פעם אחת, ואז חזרו לכאן.
      </p>}
      <p className="admin-hint">הנחה מיוחדת מחליפה את ההנחה הכללית ולא מתווספת עליה. המחיר המוזל והתווית מוצגים באתר, וההנחה חלה גם בקופה. השינוי בקופה עשוי לקחת כדקה.</p>
    </AdminForm>
    <OffersPageToggle key={String(discount.onOffersPage)} handle={handle} initial={discount.onOffersPage} />
  </section>;
}

function OffersPageToggle({ handle, initial }: { handle: string; initial: boolean }) {
  const [checked, setChecked] = useState(initial);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string }>();
  async function change(show: boolean) {
    const data = new FormData();
    data.set("section", "offers");
    data.set("operation", "offers-page-product");
    data.set("productId", handle);
    data.set("show", show ? "yes" : "no");
    setChecked(show);
    setPending(true);
    setResult(undefined);
    try {
      const outcome = await sendAdminCommand(data);
      setResult(outcome);
      if (!outcome.ok) setChecked(!show);
    } catch {
      setChecked(!show);
      setResult({ ok: false, message: "השמירה נכשלה. נסו שוב." });
    } finally {
      setPending(false);
    }
  }
  return <div className="admin-fields">
    <label className="admin-check">הצגת המוצר בעמוד המבצעים
      <input type="checkbox" checked={checked} disabled={pending} onChange={event => change(event.target.checked)} /></label>
    <p className="admin-hint">כשהתיבה מסומנת, המוצר מופיע בעמוד «המבצעים שלנו» גם בלי הנחה. מוצר עם הנחה שמוצגת בעמוד המבצעים מופיע שם גם בלי הסימון. את המיקום שלו בעמוד קובעים במסך «עמוד מבצעים».</p>
    {result && <p className="admin-feedback" data-ok={result.ok || undefined} role={result.ok ? "status" : "alert"}>{result.message}</p>}
  </div>;
}

function DeleteProductButton({ productId, title, handle, onDeleted }: { productId: string; title: string; handle: string; onDeleted: (message: string) => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return <div className="admin-row-remove">
    <button type="button" className="admin-remove" disabled={pending} onClick={async () => {
      if (pending || !window.confirm(`למחוק את "${title}" מהחנות? המחיקה מסירה את המוצר ואת כל הווריאציות שלו.`)) return;
      const data = new FormData();
      data.set("section", "edit-product");
      data.set("operation", "delete");
      data.set("handle", handle);
      data.set("productId", productId);
      setPending(true);
      setError("");
      try {
        const outcome = await sendAdminCommand(data, endpoint);
        if (outcome.ok) onDeleted(outcome.message);
        else setError(outcome.message);
      } catch {
        setError("מחיקת המוצר נכשלה. נסו שוב.");
      } finally {
        setPending(false);
      }
    }}>{pending ? "מוחקים…" : "מחיקת מוצר"}</button>
    {error && <span className="admin-feedback" role="alert">{error}</span>}
  </div>;
}
