import { revalidatePath } from "next/cache";
import { isAdmin } from "@/lib/admin/access";
import { adminRequestOrigin } from "@/lib/admin/request-origin";
import { AdminEditBusy, changeAdminStore } from "@/lib/admin/storage";
import { matchesReviewProduct, faceDrafts, preparationIssue, productPhotoUrls } from "@/lib/admin/face-reviews";
import { loadShopCatalog } from "@/lib/shopify/load-catalog";

class StaleDecision extends Error {}

export async function POST(request: Request) {
  if (!adminRequestOrigin(request)) return Response.json({}, { status: 403 });
  if (!await isAdmin()) return Response.json({ message: "נדרשת כניסה מחדש לניהול." }, { status: 401 });
  const form = await request.formData();
  const draft = faceDrafts.find(item => item.id === form.get("id"));
  const decision = form.get("decision");
  const expected = form.get("expected");
  if (!draft || (decision !== "approved" && decision !== "rejected") || !["approved", "rejected", "pending"].includes(String(expected))) {
    return Response.json({ message: "בחירת התמונה אינה תקינה." }, { status: 400 });
  }
  try {
    if (decision === "approved") {
      if (preparationIssue(draft.productId, draft.source, draft.id)) throw new StaleDecision("התמונה דורשת עריכה נוספת.");
      const { products } = await loadShopCatalog();
      const matches = products.some(item => matchesReviewProduct(draft, item.id) && productPhotoUrls(item).has(draft.source));
      if (!matches) throw new StaleDecision("צילום המקור השתנה בקטלוג.");
    }
    await changeAdminStore(store => {
      const current = store.faceDecisions?.[draft.id] ?? "pending";
      if (current === decision) return;
      if (current !== expected) throw new StaleDecision("ההחלטה השתנתה בחלון אחר. רעננו את העמוד.");
      (store.faceDecisions ??= {})[draft.id] = decision;
    });
    revalidatePath("/", "layout");
    return Response.json({ status: decision });
  } catch (error) {
    if (error instanceof StaleDecision || error instanceof AdminEditBusy) return Response.json({ message: error.message }, { status: 409 });
    console.error("Face review decision failed", error);
    return Response.json({ message: "שמירת ההחלטה נכשלה. רעננו ונסו שוב." }, { status: 503 });
  }
}
