import { adminRequest } from "@/lib/admin/database";
import { shopDomain } from "@/lib/shopify/config";
import { isAdmin } from "@/lib/admin/access";
import { readAdminStore } from "@/lib/admin/storage";
import { approvedRevision, faceDrafts } from "@/lib/admin/face-reviews";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  const draft = faceDrafts.find(item => item.id === id || item.previousIds?.includes(id));
  if (!draft) return new Response(null, { status: 404, headers });
  const { faceDecisions } = await readAdminStore();
  const url = new URL(request.url);
  if (approvedRevision(draft, faceDecisions) !== id && !(id === draft.id && url.pathname.startsWith("/admin/") && await isAdmin())) {
    return new Response(null, { status: 404, headers });
  }
  const width = url.searchParams.get("width");
  const suffix = width === "320" || width === "640" ? "-" + width : "";
  const image = await adminRequest("/storage/v1/object/authenticated/ahim-face-reviews/" + shopDomain() + "/" + id + suffix + ".webp");
  return new Response(image.body, { headers: { ...headers, "Content-Type": "image/webp" } });
}
