import { isAdmin } from "@/lib/admin/access";
import { adminRequestOrigin } from "@/lib/admin/request-origin";
import { InvalidProductEdit } from "@/lib/admin/edit-product";
import { createPromotion, deletePromotion, endPromotion, InvalidPromotion, refreshPromotionCategory, updatePromotion } from "@/lib/admin/promotions";
import { PromotionEligibilityError } from "@/lib/admin/promotion-eligibility";
import { createSaleCampaign, deleteSaleCampaign, InvalidSaleCampaign, updateSaleCampaign } from "@/lib/admin/sale-campaigns";

export const maxDuration = 240;

const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  if (!adminRequestOrigin(request)) return Response.json({ message: "הבקשה לא אושרה." }, { headers, status: 403 });
  if (!(await isAdmin())) return Response.json({ message: "התחברו שוב לניהול החנות." }, { headers, status: 401 });
  try {
    const form = await request.formData();
    const operation = form.get("operation");
    if (operation === "end" || operation === "refresh-category" || operation === "delete") {
      const id = form.get("id");
      if (typeof id !== "string") throw new InvalidPromotion("בחרו מבצע.");
      if (operation === "delete" && id.startsWith("sale:")) await deleteSaleCampaign(id);
      else if (operation === "end") await endPromotion(id);
      else if (operation === "delete") await deletePromotion(id);
      else await refreshPromotionCategory(id);
    } else if (operation === "create" && form.get("method") === "sale") {
      await createSaleCampaign(form);
    } else if (operation === "create") {
      await createPromotion(form);
    } else if (operation === "update" && form.get("method") === "sale") {
      await updateSaleCampaign(form);
    } else if (operation === "update") {
      await updatePromotion(form);
    } else {
      throw new InvalidPromotion("פעולת המבצע אינה תקינה.");
    }
    const message = operation === "refresh-category" ? "מוצרי הקטגוריה עודכנו."
      : operation === "delete" ? "המבצע נמחק." : "השינויים נשמרו.";
    return Response.json({ ok: true, message }, { headers });
  } catch (error) {
    if (error instanceof InvalidPromotion || error instanceof PromotionEligibilityError || error instanceof InvalidSaleCampaign || error instanceof InvalidProductEdit) {
      return Response.json({ message: error.message }, { headers, status: 422 });
    }
    console.error("Shopify promotion request failed", error);
    const message = "Shopify לא השלימה את עדכון המבצע. בדקו את הרשאות המוצרים וההנחות ונסו שוב.";
    return Response.json({ message }, { headers, status: 502 });
  }
}
