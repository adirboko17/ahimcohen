import "server-only";
import { adminRequest } from "@/lib/admin/database";
import { readBusinessQuote } from "@/lib/admin/business-quotes";
import { shopDomain } from "@/lib/shopify/config";
import { adminEmail, emailEnabled, sendEmail } from "./resend";
import { quoteEmail, supplierDigestEmail, type SupplierDigest } from "./templates";

const table = "/rest/v1/ahim_admin_emails";
const shop = () => ({ shop_domain: "eq." + shopDomain() });

type PendingEmail = { id: string; attempts: number; reference: string } &
  ({ kind: "quote"; payload: null } | { kind: "supplier-digest"; payload: SupplierDigest });

export async function enqueueQuoteEmail(id: string) {
  await adminRequest(table, {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates" },
    body: JSON.stringify({ shop_domain: shopDomain(), kind: "quote", reference: id }),
  }, { on_conflict: "shop_domain,kind,reference" });
}

async function deliver(job: PendingEmail, recipient: string) {
  try {
    const message = job.kind === "quote" ? quoteEmail(job.reference, await readBusinessQuote(job.reference))
      : supplierDigestEmail(job.payload);
    await sendEmail(recipient, message, `admin/${job.id}`);
    await adminRequest(table, { method: "PATCH", body: JSON.stringify({ sent_at: new Date().toISOString() }) },
      { ...shop(), id: "eq." + job.id, attempts: "eq." + job.attempts });
  } catch (error) {
    console.error(`Could not deliver queued ${job.kind} email ${job.id}`, error);
  }
}

export async function deliverQueuedAdminEmails(quote?: string) {
  const recipient = adminEmail();
  if (!recipient || !emailEnabled()) return;
  const response = await adminRequest("/rest/v1/rpc/ahim_claim_admin_emails", {
    method: "POST",
    body: JSON.stringify({ p_shop: shopDomain(), p_quote: quote ?? null }),
  });
  const jobs = await response.json() as PendingEmail[];
  // The claim is small, and sequential sends stay within normal Resend rate limits.
  for (const job of jobs) await deliver(job, recipient);
}
