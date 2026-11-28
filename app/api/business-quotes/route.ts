import { after } from "next/server";
import { maxLogoBytes } from "@/lib/business-quotes";
import { InvalidQuote, submitBusinessQuote } from "@/lib/admin/business-quotes";
import { adminRequestOrigin } from "@/lib/admin/request-origin";
import { deliverQueuedAdminEmails, enqueueQuoteEmail } from "@/lib/email/admin-queue";
import { adminEmail, emailEnabled } from "@/lib/email/resend";
import { registerCloudWorker } from "@/lib/suppliers/cloud-worker";

export const maxDuration = 90;

export async function POST(request: Request) {
  if (!adminRequestOrigin(request)) return new Response(null, { status: 403 });
  if (Number(request.headers.get("content-length")) > maxLogoBytes + 256 * 1024) {
    return Response.json({ message: "הבקשה גדולה מדי. בחרו לוגו בגודל של עד 4 MB." }, { status: 413 });
  }
  let form;
  try { form = await request.formData(); } catch { return Response.json({ message: "טופס הבקשה אינו תקין." }, { status: 400 }); }
  try {
    const id = await submitBusinessQuote(form);
    if (adminEmail() && emailEnabled()) {
      await enqueueQuoteEmail(id);
      after(async () => {
        const results = await Promise.allSettled([registerCloudWorker(), deliverQueuedAdminEmails(id)]);
        for (const result of results) {
          if (result.status === "rejected") console.error("Could not start quote email delivery", result.reason);
        }
      });
    }
    return Response.json({ id }, { status: 201 });
  } catch (error) {
    if (error instanceof InvalidQuote) return Response.json({ message: error.message }, { status: 400 });
    console.error("Could not store business quote", error);
    return Response.json({ message: "לא התקבל אישור שליחה. הפרטים נשמרו בטופס ואפשר לנסות שוב." }, { status: 503 });
  }
}
