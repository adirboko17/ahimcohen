import { revalidateTag } from "next/cache";
import { isAdmin } from "@/lib/admin/access";
import { adminRequestOrigin } from "@/lib/admin/request-origin";
import { InvalidPromotion, readProductDiscount, saveProductDiscount } from "@/lib/admin/promotions";
import { PromotionEligibilityError } from "@/lib/admin/promotion-eligibility";
import { InvalidProductEdit } from "@/lib/admin/edit-product";
import { SalePriceGuardError } from "@/lib/admin/sale-price-guard";
import { AdminEditBusy } from "@/lib/admin/storage";

export const maxDuration = 240;
const headers = { "Cache-Control": "private, no-store" };

function failure(error: unknown) {
  if (error instanceof InvalidPromotion || error instanceof PromotionEligibilityError ||
      error instanceof InvalidProductEdit || error instanceof SalePriceGuardError || error instanceof AdminEditBusy) {
    return Response.json({ message: error.message }, { headers, status: 422 });
  }
  console.error("Shopify product discount request failed", error);
  return Response.json({ message: "Shopify לא השלימה את עדכון ההנחה. נסו שוב." }, { headers, status: 502 });
}

export async function GET(request: Request) {
  if (!(await isAdmin())) return Response.json({ message: "התחברו שוב לניהול החנות." }, { headers, status: 401 });
  try {
    const handle = new URL(request.url).searchParams.get("handle") ?? "";
    return Response.json({ discount: await readProductDiscount(handle) }, { headers });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  if (!adminRequestOrigin(request)) return Response.json({ message: "הבקשה לא אושרה." }, { headers, status: 403 });
  if (!(await isAdmin())) return Response.json({ message: "התחברו שוב לניהול החנות." }, { headers, status: 401 });
  try {
    await saveProductDiscount(await request.formData());
    revalidateTag("shop-catalog");
    return Response.json({ ok: true, message: "ההנחה של המוצר נשמרה. העדכון בקופה עשוי לקחת כדקה." }, { headers });
  } catch (error) {
    return failure(error);
  }
}
