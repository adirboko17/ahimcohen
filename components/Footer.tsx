"use client";

import Link from "next/link";
import { AccountLink } from "./AccountLink";
import { FormEvent, useState } from "react";
import { useCatalog } from "@/lib/catalog-context";
import { newsletterConsent } from "@/lib/newsletter-consent";

export function Footer() {
  const { categories } = useCatalog();
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean }>();
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (sending) return;
    setSending(true);
    setFeedback(undefined);
    try {
      const response = await fetch("/api/newsletter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, consent }),
      });
      const { message } = await response.json();
      setFeedback({ message, error: !response.ok });
      if (response.ok) {
        setEmail("");
        setConsent(false);
      }
    } catch {
      setFeedback({ message: "החיבור לשרת נכשל. אפשר לנסות שוב.", error: true });
    } finally {
      setSending(false);
    }
  };
  return (
    <footer className="site-footer">
      <div className="foot-in">
        <div className="foot-hero">
          <span className="k foot-title">
            5% הנחה
            <br />
            לקנייה בחנות.
          </span>
          <form onSubmit={onSubmit} className="foot-newsletter" aria-busy={sending}>
            <span style={{ fontSize: 15, color: "#bdbdb7" }}>הרשמו למבצעים והטבות במייל.</span>
            <div className="mail">
              <input type="email" autoComplete="email" maxLength={254} required placeholder="כתובת אימייל" value={email}
                onChange={(e) => setEmail(e.target.value)} aria-label="כתובת אימייל" disabled={sending} />
              <button className="btn btn-yellow" style={{ height: 56, padding: "0 26px", fontSize: 16 }} type="submit" disabled={sending}>
                {sending ? "שולח…" : "הרשמה"}
              </button>
            </div>
            <label className="foot-newsletter-consent">
              <input type="checkbox" required checked={consent} onChange={e => setConsent(e.target.checked)} disabled={sending} />
              <span>{newsletterConsent}</span>
            </label>
            <Link className="foot-newsletter-privacy" href="/info/privacy">מדיניות פרטיות</Link>
            {feedback && <p className="foot-newsletter-feedback" role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
          </form>
        </div>
        <div className="foot-cols">
          <div className="col">
            <img src="/logo.avif" width={330} height={67} alt="Cohen Brothers" className="logo-inv" />
            <span style={{ fontSize: 15, lineHeight: 1.8, color: "#bdbdb7" }}>
              הפועלים 20, באר שבע
              <br />
              <a href="tel:08-6233803" style={{ color: "#fff", direction: "ltr", display: "inline-block" }}>
                08-6233803
              </a>
              <br />
              <a href="mailto:Hazmanot@ahim-cohen.co.il" style={{ color: "#fff" }}>
                Hazmanot@ahim-cohen.co.il
              </a>
            </span>
          </div>
          <div className="col">
            <span style={{ fontSize: 15, fontWeight: 800, marginBottom: 4 }}>קטגוריות</span>
            <Link href="/brands">מותגים</Link>
            {categories.slice(0, 6).map((c) => (
              <Link key={c.id} href={`/c/${c.id}`}>
                {c.name}
              </Link>
            ))}
          </div>
          <div className="col">
            <span style={{ fontWeight: 800, marginBottom: 4 }}>שירות</span>
            <Link href="/business">הזמנות לעסקים</Link>
            <Link href="/info/shipping">משלוחים והחזרות</Link>
            <Link href="/info/faq">שאלות נפוצות</Link>
            <Link href="/info/contact">צור קשר</Link>
            <AccountLink>החשבון שלי</AccountLink>
          </div>
          <div className="col">
            <span style={{ fontWeight: 800, marginBottom: 4 }}>מידע</span>
            <Link href="/info/terms">תקנון האתר</Link>
            <Link className="cancel-link" href="/info/terms#cancellation">ביטול עסקה</Link>
            <Link href="/info/privacy">מדיניות פרטיות</Link>
            <Link href="/info/accessibility">הצהרת נגישות</Link>
            <a href="https://www.instagram.com/ahim.cohen" target="_blank" rel="noreferrer">
              אינסטגרם
            </a>
            <a href="https://www.facebook.com/ahimcohen100/" target="_blank" rel="noreferrer">
              פייסבוק
            </a>
          </div>
        </div>
        <div className="foot-bottom">
          <span>© האחים כהן · כל הזכויות שמורות</span>
          <span style={{ letterSpacing: ".2em", fontWeight: 700 }}>QUALITY AT WORK</span>
        </div>
      </div>
    </footer>
  );
}
