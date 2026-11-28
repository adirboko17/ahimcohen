import "server-only";
import type { BusinessQuote } from "@/lib/business-quotes";
import { supplierUrl } from "@/lib/suppliers/catalog-model";
import { isEmailAddress, siteUrl, type Email } from "./resend";

const yellow = "#ffda28";
const ink = "#20221f";
const muted = "#535950";
const rule = "#d9dcd4";
const number = new Intl.NumberFormat("he-IL");
const date = new Intl.DateTimeFormat("he-IL", { dateStyle: "short", timeZone: "Asia/Jerusalem" });
const longDate = new Intl.DateTimeFormat("he-IL", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jerusalem" });
const table = 'role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"';
const dataTable = 'width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;table-layout:fixed"';
const cell = "padding:12px 4px;border-bottom:1px solid " + rule;
const labelStyle = "font-size:13px;color:" + muted;

function escapeHtml(value: string) {
  const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return value.replace(/[&<>"']/g, character => entities[character]);
}

const href = (path: string) => escapeHtml(siteUrl(path));
const field = (value: string) => `<span dir="auto" style="overflow-wrap:anywhere;word-break:break-word">${escapeHtml(value)}</span>`;
const heading = (html: string) => `<h1 style="margin:0;font-size:32px;line-height:1.18;letter-spacing:-1px;color:${ink}">${html}</h1>`;
const section = (label: string, top = 26) => `<h2 style="margin:${top}px 0 8px;font-size:18px;line-height:1.35">${label}</h2>`;
const copy = (html: string) => `<p style="margin:6px 0 0;line-height:1.55">${html}</p>`;
const action = (label: string, path: string) => `<a href="${href(path)}" style="display:inline-block;background-color:${ink};border:12px solid ${ink};border-left-width:21px;border-right-width:21px;color:#ffffff;font-size:15px;line-height:20px;font-weight:bold;text-decoration:none">${label}</a>`;

function layout(context: string, preview: string, body: string, footer = "") {
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>@media(max-width:480px){.outer{padding:8px 4px!important}.inset{padding-left:16px!important;padding-right:16px!important}.wordmark{width:143px!important;height:auto!important}}</style></head>
<body dir="rtl" style="margin:0;background-color:#f0f1ec;font:16px/1.45 Arial,Helvetica,sans-serif;color:${ink}">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escapeHtml(preview)}</div>
<table ${table} bgcolor="#f0f1ec"><tr><td class="outer" align="center" style="padding:26px 10px">
<!--[if mso]><table role="presentation" width="600" align="center"><tr><td><![endif]-->
<table ${table} bgcolor="#ffffff" dir="rtl" align="center" style="max-width:600px;text-align:right;font-family:Arial,Helvetica,sans-serif;color:${ink}">
<tr><td class="inset" style="padding:22px 30px;border-bottom:1px solid ${rule}"><table ${table}><tr>
<td align="right"><img class="wordmark" src="cid:cohen-brothers" width="172" height="35" alt="האחים כהן" style="display:block;width:172px;height:35px;border:0"></td>
<td align="left" style="${labelStyle};font-weight:bold">${context}</td></tr></table></td></tr>
${body}${footer ? `<tr><td class="inset" style="padding:18px 30px;border-top:1px solid ${rule};font-size:13px;line-height:1.75;color:${muted}">${footer}</td></tr>` : ""}
</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;
}

const padded = (html: string) => `<tr><td class="inset" style="padding:25px 30px 30px;overflow-wrap:anywhere">${html}</td></tr>`;

export function quoteEmail(id: string, { contact, items, branding, logoName }: BusinessQuote): Email {
  const title = "בקשה חדשה להצעת מחיר";
  const quotePath = `/admin?tab=quotes&quote=${id}`;
  const logoPath = `/admin/quote-logo/${id}`;
  const products = items.map(item => ({
    ...item,
    total: Object.values(item.sizes).reduce((sum, qty) => sum + qty, 0),
    sizesList: Object.entries(item.sizes).map(([size, qty]) => `${size} × ${number.format(qty)}`),
  }));
  const units = products.reduce((sum, item) => sum + item.total, 0);
  const summary = units === 1 ? "יחידה אחת" : `${number.format(units)} יחידות`;
  const contactRows = [["איש קשר", contact.name], ["טלפון", contact.phone], ["דוא״ל", contact.email]].filter(([, value]) => value);
  const details = contactRows.map(([label, value]) => {
    let content = field(value);
    if (label === "דוא״ל" && isEmailAddress(value)) content = `<a dir="ltr" style="color:${ink};word-break:break-all" href="mailto:${escapeHtml(value)}">${escapeHtml(value)}</a>`;
    if (label === "טלפון" && /^[+\d\s().-]+$/.test(value)) content = `<a dir="ltr" style="color:${ink}" href="tel:${value.replace(/[^\d+]/g, "")}">${escapeHtml(value)}</a>`;
    return `<tr><th scope="row" align="right" width="75" style="${labelStyle};font-weight:normal;padding:3px 0">${label}</th><td style="padding:3px 0">${content}</td></tr>`;
  }).join("");
  const rows = products.map(item => `<tr><td style="${cell}"><strong>${field(item.name)}</strong><br>
<span style="${labelStyle}">מק״ט ${field(item.sku)}${item.color ? " · " + field(item.color) : ""}</span><br>
<span style="font-size:14px">${item.sizesList.map(size => `<span dir="ltr" style="display:inline-block">${escapeHtml(size)}</span>`).join(" &nbsp;·&nbsp; ")}</span></td>
<td align="center" style="${cell};font-size:19px;font-weight:bold">${number.format(item.total)}</td></tr>`).join("");
  const notes = contact.notes ? section("הערות הלקוח") + copy(escapeHtml(contact.notes).replace(/\r?\n/g, "<br>")) : "";
  const placements = branding.join(" · ");
  const logo = logoName ? `<a href="${href(logoPath)}" style="color:${ink}">הורדת קובץ הלוגו</a> &nbsp; ${field(logoName)}` : "לא צורף קובץ לוגו";
  const body = padded(`<table ${table}><tr><td style="border-right:5px solid ${yellow};padding:2px 13px">${heading(field(contact.org))}${copy(`התקבלה בקשה להצעת מחיר עבור ${summary}.`)}</td></tr></table>` +
    section("פרטי קשר") + `<table cellpadding="0" cellspacing="0" width="100%">${details}</table>` +
    section("פריטים להצעת המחיר") + `<table ${dataTable}><thead><tr bgcolor="#f0f1ec"><th align="right" style="padding:8px;font-size:13px">פריט ומידות</th><th width="64" align="center" style="font-size:13px">יחידות</th></tr></thead><tbody>${rows}</tbody></table>` +
    section("הנחיות מיתוג") + copy(field(placements)) + copy(logo) + notes +
    `<p style="margin:24px 0 0">${action("לפתיחת הבקשה", quotePath)}</p>`);
  const text = [title, contact.org, summary, ...contactRows.map(row => row.join(" – ")), "פריטים להצעת המחיר",
    ...products.map(item => [item.name, item.sku, item.color, item.sizesList.join(" · ")].filter(Boolean).join(" · ")),
    "הנחיות מיתוג", placements, logoName ? `${logoName} · ${siteUrl(logoPath)}` : "לא צורף קובץ לוגו",
    contact.notes, siteUrl(quotePath)].filter(Boolean).join("\n");
  return { subject: `${title} – ${contact.org.replace(/\s+/g, " ")}`, text, html: layout("הזמנות לעסקים", `${contact.org} · ${summary}`, body),
    ...(isEmailAddress(contact.email) && { reply_to: contact.email }) };
}

export function welcomeEmail(code: string, token: string): Email {
  const unsubscribe = `/newsletter/unsubscribe/${token}`;
  const intro = "תודה שהצטרפת לדיוור של האחים כהן.";
  const instructions = "בקופה מזינים את הקוד בשדה ההנחה. הקוד אישי ותקף לרכישה אחת.";
  const address = "האחים כהן · הפועלים 20, באר שבע";
  const body = `<tr><td class="inset" bgcolor="${yellow}" style="padding:24px 30px 25px">
<h1 style="margin:0;font-size:29px;line-height:1.15;letter-spacing:-0.8px"><span dir="ltr" style="display:inline-block;font-family:Arial,sans-serif;font-size:74px;line-height:1;font-weight:bold;letter-spacing:-5px">5%</span><br>הנחה לקנייה הבאה</h1>
</td></tr>` + padded(copy(intro) +
    `<table ${table} style="margin-top:18px"><tr><td align="center" bgcolor="#f5f5ef" style="padding:14px 6px;border-top:1px dashed #909489;border-bottom:1px dashed #909489">
<div style="${labelStyle}">קוד ההנחה שלך</div><strong dir="ltr" style="display:block;margin:4px 0;font:700 18px/1.4 'Courier New',monospace;color:${ink}">${escapeHtml(code)}</strong></td></tr></table>` +
    copy(instructions) + `<p style="margin:20px 0 0">${action("לקנייה באתר", "/")}</p>`);
  const footer = `${address} · <a dir="ltr" href="tel:086233803" style="color:${muted}">08-6233803</a><br>
<a dir="ltr" href="mailto:Hazmanot@ahim-cohen.co.il" style="color:${muted}">Hazmanot@ahim-cohen.co.il</a> · <a href="${href(unsubscribe)}" style="color:${muted}">הסרה מרשימת הדיוור</a>`;
  return { subject: "פרסומת | קוד אישי ל־5% הנחה באחים כהן",
    html: layout("הטבת הצטרפות", "הקוד האישי שלך ל־5% הנחה בקנייה הבאה", body, footer),
    text: [intro, "5% הנחה לקנייה הבאה", code, instructions, siteUrl("/"), address, "08-6233803", "Hazmanot@ahim-cohen.co.il", "הסרה מרשימת הדיוור", siteUrl(unsubscribe)].join("\n") };
}

export type SupplierDigest = {
  start: string;
  end: string;
  suppliers: { domain: string; discovered: number; pending: number }[];
  scanned: number;
};

export function supplierDigestEmail({ start, end, suppliers, scanned }: SupplierDigest): Email {
  const discovered = suppliers.reduce((sum, supplier) => sum + supplier.discovered, 0);
  const pending = suppliers.reduce((sum, supplier) => sum + supplier.pending, 0);
  const status = pending === 0 ? "אין מוצרים שממתינים לבדיקה" : pending === 1 ? "מוצר אחד ממתין לבדיקה" : `${number.format(pending)} מוצרים ממתינים לבדיקה`;
  const period = longDate.formatRange(new Date(start), new Date(end));
  const newProducts = discovered === 0 ? "השבוע לא התגלו מוצרים חדשים." : discovered === 1 ? "השבוע התגלה מוצר חדש אחד." : `השבוע התגלו ${number.format(discovered)} מוצרים חדשים.`;
  const scans = scanned === 0 ? "השבוע לא נרשמה סריקה אוטומטית שהסתיימה בהצלחה." : scanned === 1 ? "סריקה אוטומטית הושלמה השבוע אצל ספק אחד." : `סריקות אוטומטיות הושלמו השבוע אצל ${number.format(scanned)} ספקים.`;
  const rows = suppliers.map(s => ({ ...s, path: supplierUrl(s.domain, s.pending ? "review" : "catalog") }));
  const supplierTable = rows.length ? section("פירוט לפי ספק", 0) + `<table ${dataTable}><thead><tr bgcolor="#f0f1ec">
<th align="right" width="48%" style="padding:9px 6px;font-size:13px">ספק</th><th align="center" style="font-size:13px">חדשים השבוע</th><th align="center" style="font-size:13px">לבדיקה</th></tr></thead>
<tbody>${rows.map(s => `<tr><td style="${cell};word-break:break-word"><a href="${href(s.path)}" dir="ltr" style="display:inline-block;max-width:100%;color:${ink};font-weight:bold;word-break:break-word">${escapeHtml(s.domain)}</a></td><td align="center" style="${cell}">${number.format(s.discovered)}</td><td align="center" style="${cell};font-weight:bold">${number.format(s.pending)}</td></tr>`).join("")}</tbody></table>` : "";
  const pendingSuppliers = rows.filter(s => s.pending);
  const destination = pendingSuppliers.length === 1 ? action("לבדיקת המוצרים אצל הספק", pendingSuppliers[0].path) : action("לניהול הספקים", supplierUrl());
  const body = `<tr><td class="inset" bgcolor="#28342d" style="padding:24px 30px;color:#ffffff">
<p style="margin:0 0 8px;font-size:14px;color:#e0e7dc">${period}</p>
<h1 style="margin:0;font-size:30px;line-height:1.25;color:#ffffff">${status}</h1>
<p style="margin:8px 0 0;font-size:16px;color:#ffdf54">${newProducts}</p></td></tr>` +
    padded(supplierTable +
      (pending ? `<p style="margin:12px 0 0;${labelStyle}">העמודה ״לבדיקה״ כוללת גם מוצרים משבועות קודמים.</p>` : "") +
      `<p style="margin:${rows.length ? "22px" : "0"} 0 0">${destination}</p>`);
  return { subject: `סיכום ספקים · ${status} · ${date.format(new Date(end))}`, html: layout("דוח ספקים שבועי", newProducts, body, scans),
    text: [period, status, newProducts, ...rows.map(s => `${s.domain} · חדשים השבוע: ${s.discovered} · לבדיקה: ${s.pending} · ${siteUrl(s.path)}`), scans, siteUrl(supplierUrl())].join("\n") };
}
