import { isAdmin } from "@/lib/admin/access";
import { adminRequestOrigin } from "@/lib/admin/request-origin";
import { createPromotion, endPromotion, InvalidPromotion, refreshPromotionCategory } from "@/lib/admin/promotions";
import { PromotionEligibilityError } from "@/lib/admin/promotion-eligibility";

export const maxDuration = 240;

const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  if (!adminRequestOrigin(request)) return Response.json({ message: "הבקשה לא אושרה." }, { headers, status: 403 });
  if (!(await isAdmin())) return Response.json({ message: "התחברו שוב לניהול החנות." }, { headers, status: 401 });
  try {
    const form = await request.formData();
    const operation = form.get("operation");
    if (operation === "end" || operation === "refresh-category") {
      const id = form.get("id");
      if (typeof id !== "string") throw new InvalidPromotion("בחרו מבצע.");
      if (operation === "end") await endPromotion(id);
      else await refreshPromotionCategory(id);
    } else if (operation === "create") {
      await createPromotion(form);
    } else {
      throw new InvalidPromotion("פעולת המבצע אינה תקינה.");
    }
    return Response.json({ ok: true, message: operation === "refresh-category" ? "מוצרי הקטגוריה עודכנו." : "השינויים נשמרו." }, { headers });
  } catch (error) {
    if (error instanceof InvalidPromotion || error instanceof PromotionEligibilityError) {
      return Response.json({ message: error.message }, { headers, status: 422 });
    }
    console.error("Shopify promotion request failed", error);
    const message = "Shopify לא השלימה את עדכון המבצע. בדקו את הרשאות המוצרים וההנחות ונסו שוב.";
    return Response.json({ message }, { headers, status: 502 });
  }
}
