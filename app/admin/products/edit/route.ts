import { revalidateTag } from "next/cache";
import { isAdmin } from "@/lib/admin/access";
import { adminRequestOrigin } from "@/lib/admin/request-origin";
import { InvalidProductEdit, readEditableProduct, saveProductEdit } from "@/lib/admin/edit-product";
import { SalePriceGuardError } from "@/lib/admin/sale-price-guard";
import { shopFilter, supplierRequest } from "@/lib/suppliers/storage";

export const maxDuration = 180;
const headers = { "Cache-Control": "private, no-store" };

function failure(error: unknown) {
  if (error instanceof InvalidProductEdit || error instanceof SalePriceGuardError) {
    return Response.json({ message: error.message }, { headers, status: 422 });
  }
  console.error("Shopify product editor request failed", error);
  return Response.json({ message: "לא הצלחנו לאמת את פרטי המוצר מול Shopify. נסו שוב." }, { headers, status: 502 });
}

export async function GET(request: Request) {
  if (!(await isAdmin())) return Response.json({ message: "התחברו שוב לניהול החנות." }, { headers, status: 401 });
  try {
    const handle = new URL(request.url).searchParams.get("handle") ?? "";
    return Response.json({ product: await readEditableProduct(handle) }, { headers });
  } catch (error) {
    return failure(error);
  }
}

async function retireSupplierProduct(productId: string) {
  if (!/^gid:\/\/shopify\/Product\/\d+$/.test(productId)) return;
  const rows = await supplierRequest<{ supplier: string; source_id: string; review_state: string }>("ahim_supplier_previews", "GET", {
    ...shopFilter(), shopify_product_id: "eq." + productId, select: "supplier,source_id,review_state", limit: "5",
  });
  for (const row of rows) {
    if (row.review_state === "ignored") continue;
    const saved = await supplierRequest<{ source_id: string }>("ahim_supplier_previews", "PATCH", {
      ...shopFilter(), supplier: "eq." + row.supplier, source_id: "eq." + row.source_id,
      shopify_product_id: "eq." + productId, select: "source_id",
    }, { review_state: "ignored" });
    if (saved.length !== 1) throw new Error("הקישור לספק לא עודכן.");
  }
}

export async function POST(request: Request) {
  if (!adminRequestOrigin(request)) return Response.json({ message: "הבקשה לא אושרה." }, { headers, status: 403 });
  if (!(await isAdmin())) return Response.json({ message: "התחברו שוב לניהול החנות." }, { headers, status: 401 });
  try {
    const form = await request.formData();
    const changed = await saveProductEdit(form);
    if (changed) revalidateTag("shop-catalog");
    if (form.get("operation") === "delete") {
      let warning = "";
      try { await retireSupplierProduct(String(form.get("productId") ?? "")); }
      catch (error) {
        console.error("Could not detach deleted product from its supplier", error);
        warning = "המוצר נמחק. עדכון הקישור לספק לא הושלם.";
      }
      return Response.json({ ok: true, ...(warning && { warning: true }), message: warning || "המוצר נמחק." }, { headers });
    }
    return Response.json({ ok: true, message: changed ? "השינויים נשמרו." : "אין שינויים לשמירה." }, { headers });
  } catch (error) {
    return failure(error);
  }
}
