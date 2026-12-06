import { isAdmin } from "@/lib/admin/access";
import { adminRequestOrigin } from "@/lib/admin/request-origin";
import { InvalidCartRewards, saveCartRewards } from "@/lib/admin/cart-rewards";
import { PromotionEligibilityError } from "@/lib/admin/promotion-eligibility";
import { AdminEditBusy } from "@/lib/admin/storage";

export const maxDuration = 240;

const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  if (!adminRequestOrigin(request)) return Response.json({ message: "הבקשה לא אושרה." }, { headers, status: 403 });
  if (!(await isAdmin())) return Response.json({ message: "התחברו שוב לניהול החנות." }, { headers, status: 401 });
  try {
    await saveCartRewards(await request.formData());
    return Response.json({ ok: true, message: "מבצעי הסל נשמרו ופורסמו ב־Shopify." }, { headers });
  } catch (error) {
    if (error instanceof InvalidCartRewards || error instanceof PromotionEligibilityError || error instanceof AdminEditBusy) {
      return Response.json({ message: error.message }, { headers, status: 422 });
    }
    console.error("Shopify cart reward request failed", error);
    return Response.json({ message: "Shopify לא השלימה את עדכון מבצעי הסל. בדקו את הרשאות ההנחות ונסו שוב." }, { headers, status: 502 });
  }
}
