import { revalidateTag } from "next/cache";
import { isAdmin } from "@/lib/admin/access";
import { adminRequestOrigin } from "@/lib/admin/request-origin";
import { InvalidProductEdit, readEditableProduct, saveProductEdit } from "@/lib/admin/edit-product";
import { SalePriceGuardError } from "@/lib/admin/sale-price-guard";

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

export async function POST(request: Request) {
  if (!adminRequestOrigin(request)) return Response.json({ message: "הבקשה לא אושרה." }, { headers, status: 403 });
  if (!(await isAdmin())) return Response.json({ message: "התחברו שוב לניהול החנות." }, { headers, status: 401 });
  try {
    const changed = await saveProductEdit(await request.formData());
    if (changed) revalidateTag("shop-catalog");
    return Response.json({ ok: true, message: changed ? "השינויים נשמרו." : "אין שינויים לשמירה." }, { headers });
  } catch (error) {
    return failure(error);
  }
}
