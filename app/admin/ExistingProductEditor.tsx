"use client";

import { useEffect, useState } from "react";
import { AdminForm, AdminProductField } from "@/components/AdminControls";
import type { readEditableProduct } from "@/lib/admin/edit-product";

type Product = Awaited<ReturnType<typeof readEditableProduct>>;
const endpoint = "/admin/products/edit";

export function ExistingProductEditor({ initialId }: { initialId?: string }) {
  const [handle, setHandle] = useState(initialId ?? "");
  return <div className="admin-records">
    <section className="admin-panel admin-editor admin-form">
      <div className="admin-fields">
        <AdminProductField initialId={initialId} onSelection={setHandle} />
      </div>
    </section>
    {handle && <ProductEditor key={handle} handle={handle} />}
  </div>;
}

function ProductEditor({ handle }: { handle: string }) {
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
      <header className="admin-bundle-editor-header"><h2 id="product-details-title">פרטי המוצר</h2></header>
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
      <AdminForm key={variant.id} section="edit-product" operation="variant" endpoint={endpoint} onSaved={reload}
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
  </>;
}
