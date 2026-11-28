import Link from "next/link";
import { listNewsletterSubscribers } from "@/lib/admin/newsletter";

const joined = new Intl.DateTimeFormat("he-IL", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jerusalem" });

export async function NewsletterSubscribers({ requestedPage }: { requestedPage?: string }) {
  const page = requestedPage && /^[1-9]\d{0,5}$/.test(requestedPage) ? Number(requestedPage) : 1;
  const href = (number: number) => `/admin?tab=newsletter&page=${number}`;
  let result;
  try {
    result = await listNewsletterSubscribers(page);
  } catch (error) {
    console.error("Could not list newsletter subscribers", error);
    return <p className="admin-panel supplier-box" role="alert">טעינת רשימת הדיוור נכשלה. <Link href={href(page)}>טעינה מחדש</Link></p>;
  }
  return <>
    {result.subscribers.length ? (
      <div className="admin-panel admin-newsletter">
        <table aria-label="נרשמים לדיוור">
          <thead><tr><th scope="col">כתובת אימייל</th><th scope="col">מועד ההסכמה</th><th scope="col">מצב דיוור</th><th scope="col">מייל קופון</th></tr></thead>
          <tbody>{result.subscribers.map(row => <tr key={row.id}>
            <td><bdi dir="ltr">{row.email}</bdi></td>
            <td><time dateTime={row.consented_at}>{joined.format(new Date(row.consented_at))}</time></td>
            <td>{row.unsubscribed_at ? "הוסר מהדיוור" : "פעיל"}</td>
            <td>{row.coupon_sent_at ? "נשלח" : "ממתין לשליחה"}</td>
          </tr>)}</tbody>
        </table>
      </div>
    ) : <p className="admin-panel admin-empty">{page === 1 ? "עדיין אין נרשמים לדיוור." : "אין נרשמים נוספים בעמוד הזה."}</p>}
    {(page > 1 || result.hasNext) && <nav className="admin-color-pagination" aria-label="עמודי רשימת הדיוור">
      {page > 1 && <Link className="btn btn-line" href={href(page - 1)}>העמוד הקודם</Link>}
      {result.hasNext && <Link className="btn btn-line" href={href(page + 1)}>העמוד הבא</Link>}
    </nav>}
  </>;
}
