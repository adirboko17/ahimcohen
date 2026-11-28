import { adminRequestOrigin } from "@/lib/admin/request-origin";
import { subscribe } from "@/lib/admin/newsletter";
import { isEmailAddress, newsletterEmailEnabled } from "@/lib/email/resend";

export const maxDuration = 90;

export async function POST(request: Request) {
  if (!adminRequestOrigin(request)) return new Response(null, { status: 403 });
  const data = await request.json().catch(() => null);
  const email = typeof data?.email === "string" ? data.email.trim().toLowerCase() : "";
  if (!isEmailAddress(email)) return Response.json({ message: "הזינו כתובת אימייל תקינה." }, { status: 400 });
  if (data?.consent !== true) return Response.json({ message: "יש לסמן הסכמה לקבלת דיוור." }, { status: 400 });
  if (!newsletterEmailEnabled(email)) {
    return Response.json({ message: "ההרשמה לדיוור אינה זמינה כרגע. נסו שוב מאוחר יותר." }, { status: 503 });
  }
  try {
    await subscribe(email);
    return Response.json({ message: "ההרשמה נקלטה. קוד ההנחה מופיע במייל שנשלח אליכם." });
  } catch (error) {
    console.error("Could not complete newsletter signup", error);
    return Response.json({ message: "שליחת הקופון נכשלה. אפשר לנסות שוב עם אותה כתובת אימייל." }, { status: 503 });
  }
}
