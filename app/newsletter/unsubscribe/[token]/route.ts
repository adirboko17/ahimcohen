import { unsubscribeTokenPattern } from "@/lib/admin/newsletter";

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!unsubscribeTokenPattern.test(token)) return new Response(null, { status: 404 });
  const status = new URL(request.url).searchParams.get("status");
  const content = status === "success" ? '<p role="status">ההרשמה לדיוור של האחים כהן הוסרה.</p>' : `
    <p>כדי להפסיק לקבל מבצעים והטבות במייל, אשרו את ההסרה.</p>
    ${status === "error" ? '<p role="alert">לא ניתן היה לעדכן את ההרשמה כרגע. נסו שוב.</p>' : ""}
    <form action="/api/newsletter/unsubscribe" method="post">
      <input type="hidden" name="token" value="${token}">
      <button type="submit">אישור הסרה</button>
    </form>`;
  return new Response(`<!doctype html>
<html lang="he" dir="rtl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>הסרה מהדיוור | האחים כהן</title>
<style>
body{margin:0;background:#f1f0eb;color:#171717;font:16px/1.65 Arial,sans-serif}
main{box-sizing:border-box;max-width:560px;margin:48px auto;padding:24px;background:#fff;border-top:5px solid #ffda28}
h1{line-height:1.25} button{font:inherit;font-weight:bold;border:0;border-radius:6px;background:#ffda28;color:#171717;padding:10px 18px;cursor:pointer}
a{color:#26221b} :focus-visible{outline:2px solid #26221b;outline-offset:3px}
</style></head><body><main>
<strong>האחים כהן</strong><h1>הסרה מהדיוור</h1>
${content}
<p><a href="/">חזרה לחנות</a></p></main></body></html>`, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
