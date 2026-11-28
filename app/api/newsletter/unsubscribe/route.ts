import { unsubscribe, unsubscribeTokenPattern } from "@/lib/admin/newsletter";
import { adminRequestOrigin } from "@/lib/admin/request-origin";

export async function POST(request: Request) {
  const origin = adminRequestOrigin(request);
  if (!origin) return new Response(null, { status: 403 });
  const token = (await request.formData().catch(() => null))?.get("token");
  if (typeof token !== "string" || !unsubscribeTokenPattern.test(token)) return new Response(null, { status: 400 });
  const target = new URL(`/newsletter/unsubscribe/${token}`, origin);
  try {
    await unsubscribe(token);
    target.searchParams.set("status", "success");
  } catch (error) {
    console.error("Could not unsubscribe newsletter contact", error);
    target.searchParams.set("status", "error");
  }
  return Response.redirect(target, 303);
}
