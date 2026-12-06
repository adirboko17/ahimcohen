import "server-only";
import { randomBytes } from "node:crypto";
import { newsletterConsent } from "@/lib/newsletter-consent";
import { shopDomain } from "@/lib/shopify/config";
import { createNewsletterDiscount } from "@/lib/shopify/newsletter-discount";
import { sendEmail } from "@/lib/email/resend";
import { welcomeEmail } from "@/lib/email/templates";
import { adminRequest } from "./database";
import { readAdminStore } from "./storage";

const table = "/rest/v1/ahim_newsletter_subscribers";
const shop = () => ({ shop_domain: "eq." + shopDomain() });
const pageSize = 25;
type Subscriber = {
  id: string;
  email: string;
  consented_at: string;
  unsubscribed_at: string | null;
  coupon_sent_at: string | null;
};
type Signup = Subscriber & { coupon_code: string; created_at: string; coupon_ready_at: string | null; unsubscribe_token: string };

export function newNewsletterCode() {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  return Array.from(randomBytes(8), byte => alphabet[byte & 31]).join("");
}

export async function subscribe(email: string) {
  const response = await adminRequest("/rest/v1/rpc/ahim_subscribe_newsletter", {
    method: "POST",
    body: JSON.stringify({
      p_shop: shopDomain(),
      p_email: email,
      p_consent: newsletterConsent,
      p_code: newNewsletterCode(),
    }),
  });
  const [subscriber] = await response.json() as Signup[];
  if (!subscriber) throw new Error("Newsletter registration did not return a subscriber");
  if (subscriber.coupon_sent_at) return;
  const target = { ...shop(), id: "eq." + subscriber.id };
  if (!subscriber.coupon_ready_at) {
    const { cartRewards } = await readAdminStore();
    await createNewsletterDiscount(subscriber.coupon_code, subscriber.created_at,
      !!cartRewards?.discounts.active && cartRewards.discounts.combineWithCoupons);
    await adminRequest(table, { method: "PATCH", body: JSON.stringify({ coupon_ready_at: new Date().toISOString() }) },
      { ...target, coupon_ready_at: "is.null" });
  }
  // The recorded code and request key survive retries of the same signup.
  await sendEmail(email, welcomeEmail(subscriber.coupon_code, subscriber.unsubscribe_token), `newsletter/${subscriber.id}`);
  await adminRequest(table, { method: "PATCH", body: JSON.stringify({ coupon_sent_at: new Date().toISOString() }) },
    { ...target, coupon_sent_at: "is.null" });
}

export const unsubscribeTokenPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function unsubscribe(token: string) {
  await adminRequest(table, { method: "PATCH", body: JSON.stringify({ unsubscribed_at: new Date().toISOString() }) },
    { ...shop(), unsubscribe_token: "eq." + token, unsubscribed_at: "is.null" });
}

export async function listNewsletterSubscribers(page: number) {
  const response = await adminRequest(table, {}, {
    ...shop(), select: "id,email,consented_at,unsubscribed_at,coupon_sent_at",
    order: "consented_at.desc,id.desc", limit: String(pageSize + 1), offset: String((page - 1) * pageSize),
  });
  const rows = await response.json() as Subscriber[];
  return { subscribers: rows.slice(0, pageSize), hasNext: rows.length > pageSize };
}
