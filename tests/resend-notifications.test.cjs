const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const ts = require("typescript");

function load(path, dependencies = {}, env = {}, fetch = globalThis.fetch) {
  const code = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("require", "exports", "process", "fetch", code)(
    id => dependencies[id] ?? require(id), exports, { env, cwd: process.cwd }, fetch,
  );
  return exports;
}

test("signup requires consent and normalizes the address before issuing a coupon", async () => {
  const signedUp = [];
  const { POST } = load("app/api/newsletter/route.ts", {
    "@/lib/admin/request-origin": load("lib/admin/request-origin.ts", { "server-only": {} }),
    "@/lib/admin/newsletter": { subscribe: async email => signedUp.push(email) },
    "@/lib/email/resend": load("lib/email/resend.ts", { "server-only": {} }, {
      RESEND_API_KEY: "fake", RESEND_FROM_EMAIL: "store@example.com",
    }),
  });
  const request = (body, origin = "https://shop.example") => new Request("https://shop.example/api/newsletter", {
    method: "POST", headers: { host: "shop.example", origin, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  assert.equal((await POST(request({ email: "reader@example.com", consent: "true" }))).status, 400);
  assert.equal((await POST(request({ email: "reader@example.com", consent: true }, "https://outside.example"))).status, 403);
  assert.deepEqual(signedUp, []);
  assert.equal((await POST(request({ email: " Reader@Example.COM ", consent: true }))).status, 200);
  assert.deepEqual(signedUp, ["reader@example.com"]);
});

test("a failed send reuses the issued Shopify code and Resend request key on signup retry", async () => {
  const coupons = [], sends = [];
  let signup;
  const { subscribe } = load("lib/admin/newsletter.ts", {
    "server-only": {},
    "@/lib/newsletter-consent": { newsletterConsent: "explicit consent" },
    "@/lib/shopify/config": { shopDomain: () => "shop.example" },
    "@/lib/shopify/newsletter-discount": { createNewsletterDiscount: async code => coupons.push(code) },
    "./storage": { readAdminStore: async () => ({}) },
    "@/lib/email/templates": { welcomeEmail: (code, unsubscribe) => ({ code, unsubscribe }) },
    "@/lib/email/resend": { sendEmail: async (...args) => {
      sends.push(args);
      if (sends.length === 1) throw new Error("Temporary provider failure");
    } },
    "./database": { adminRequest: async (path, init, filters) => {
      const body = JSON.parse(init.body);
      if (path.startsWith("/rest/v1/rpc/")) {
        assert.equal(body.p_consent, "explicit consent");
        assert.equal(body.p_shop, "shop.example");
        signup ??= { id: "test-id", coupon_code: body.p_code, unsubscribe_token: "token" };
        return Response.json([signup]);
      }
      assert.equal(filters.shop_domain, "eq.shop.example");
      assert.equal(filters.id, "eq.test-id");
      Object.assign(signup, body);
    } },
  });
  await assert.rejects(subscribe("reader@example.com"), /Temporary provider failure/);
  await subscribe("reader@example.com");
  await subscribe("reader@example.com");
  assert.equal(coupons.length, 1);
  assert.match(coupons[0], /^[2-9A-HJ-NP-Z]{8}$/);
  assert.deepEqual(sends, Array(2).fill(["reader@example.com", { code: coupons[0], unsubscribe: "token" }, "newsletter/test-id"]));
  assert.ok(signup.coupon_sent_at);
});

test("Shopify limits the welcome discount to one total checkout and verifies an existing code on retry", async () => {
  const code = "AHIM5-0123456789ABCDEF";
  const calls = [];
  const { createNewsletterDiscount } = load("lib/shopify/newsletter-discount.ts", {
    "server-only": {},
    "./admin-bundles": { adminGraphQL: async (query, variables) => {
      calls.push(variables);
      if (query.includes("mutation")) return { discountCodeBasicCreate: { codeDiscountNode: null, userErrors: [{ code: "TAKEN" }] } };
      return { codeDiscountNodeByCode: { codeDiscount: {
        title: calls[0].discount.title, usageLimit: 1, customerGets: { value: { percentage: 0.05 } },
      } } };
    } },
  });
  await createNewsletterDiscount(code, "2026-12-01T00:00:00Z");
  assert.equal(calls[0].discount.usageLimit, 1);
  assert.equal(calls[0].discount.customerGets.value.percentage, 0.05);
  assert.deepEqual(calls[0].discount.context, { all: "ALL" });
  assert.deepEqual(calls[1], { code });
});

test("the three Resend emails include plain text, admin links and safe Hebrew HTML", async () => {
  const outbox = [];
  const resend = load("lib/email/resend.ts", { "server-only": {} }, {
    RESEND_API_KEY: "fake", RESEND_SITE_URL: "https://shop.example",
  }, async (url, init) => {
    outbox.push({ url, key: init.headers["Idempotency-Key"], email: JSON.parse(init.body) });
    return Response.json({ id: "test-email-id" });
  });
  const templates = load("lib/email/templates.ts", {
    "server-only": {}, "./resend": resend,
    "@/lib/suppliers/catalog-model": { supplierUrl: () => "/admin?tab=suppliers" },
  });
  const quote = templates.quoteEmail("quote-id", {
    contact: { org: "<עסק>", name: "שם", phone: "0521234567", email: "reader@example.com", notes: "<img src=x>" },
    items: [{ sku: "TEST-1", name: "חולצה", color: "שחור", sizes: { XL: 12 } }],
    branding: ["הדפס כיס"], logoName: "<file>.png",
  });
  assert.match(quote.html, /&lt;img src=x&gt;/);
  assert.doesNotMatch(quote.html, /<img src=x>/);
  assert.match(quote.html, /tab=quotes&amp;quote=quote-id/);
  assert.match(quote.text, /XL × 12/);
  assert.equal(quote.reply_to, "reader@example.com");
  const welcome = templates.welcomeEmail("AHIM5-0123456789ABCDEF", "token");
  assert.match(welcome.html, /newsletter\/unsubscribe\/token/);
  assert.match(welcome.text, /AHIM5-0123456789ABCDEF/);
  const digest = templates.supplierDigestEmail({
    start: "2026-11-26T16:00:00Z", end: "2026-12-03T16:00:00Z", suppliers: [], scanned: 0,
  });
  assert.match(digest.text, /השבוע לא התגלו מוצרים חדשים/);
  await resend.sendEmail("admin@example.com", quote, "admin/quote");
  await resend.sendEmail("reader@example.com", welcome, "newsletter/test");
  await resend.sendEmail("admin@example.com", digest, "admin/report");
  assert.deepEqual(outbox.map(({ key }) => key), ["admin/quote", "newsletter/test", "admin/report"]);
  for (const { url, email } of outbox) {
    assert.equal(url, "https://api.resend.com/emails");
    assert.match(email.html, /html lang="he" dir="rtl"/);
    const [logo] = email.attachments;
    assert.ok(email.html.includes('src="cid:' + logo.content_id + '"'));
    assert.equal(logo.content_type, "image/png");
    assert.equal(Buffer.from(logo.content, "base64").readUInt32BE(), 0x89504e47);
    assert.ok(email.text);
  }
});
