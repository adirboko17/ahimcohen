import "server-only";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export type Email = {
  subject: string;
  html: string;
  text: string;
  reply_to?: string;
};

export const isEmailAddress = (value: string) => value.length <= 254 && /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(value);

function sender() {
  return process.env.RESEND_FROM_EMAIL?.trim() || "האחים כהן <onboarding@resend.dev>";
}

export function adminEmail() {
  const email = process.env.RESEND_ADMIN_EMAIL?.trim() ?? "";
  return isEmailAddress(email) ? email : "";
}

export function emailEnabled() {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

export function newsletterEmailEnabled(email: string) {
  const testSender = /@resend\.dev>?$/i.test(sender());
  return emailEnabled() && (!testSender || email === adminEmail().toLowerCase());
}

export function siteUrl(path: string) {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const origin = new URL(process.env.RESEND_SITE_URL?.trim() || (host ? `https://${host}` : "https://ahim-cohen.co.il"));
  if (origin.protocol !== "https:" && !(origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname))) {
    throw new Error("Invalid RESEND_SITE_URL");
  }
  return new URL(path, origin).href;
}

export async function sendEmail(to: string, email: Email, key: string) {
  const token = process.env.RESEND_API_KEY?.trim();
  if (!token) throw new Error("RESEND_API_KEY is missing");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "Idempotency-Key": key,
    },
    body: JSON.stringify({
      from: sender(), to: [to], ...email,
      attachments: [{
        filename: "cohen-brothers.png", content_type: "image/png", content_id: "cohen-brothers",
        content: readFileSync(join(process.cwd(), "lib/email/cohen-brothers.png")).toString("base64"),
      }],
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`Resend email request failed (${response.status})`);
  const result = await response.json() as { id?: string };
  if (!result.id) throw new Error("Resend did not return a delivery ID");
}
