import { claimWakeToken } from "@/lib/suppliers/cloud-worker";
import { wakeCatalogWorker } from "@/lib/suppliers/sites";
import { deliverQueuedAdminEmails } from "@/lib/email/admin-queue";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  if (!await claimWakeToken(request.headers.get("authorization"))) return new Response(null,{status:403});
  await Promise.all([
    wakeCatalogWorker(),
    deliverQueuedAdminEmails().catch(error => console.error("Could not claim queued admin emails", error)),
  ]);
  return new Response(null,{status:204});
}
