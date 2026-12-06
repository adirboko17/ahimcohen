import Link from "next/link";
import { IconCase, IconFwd, IconPhone, IconPin } from "@/components/icons";
import styles from "./ContactPage.module.css";

const phone = "08-6233803";
const email = "Hazmanot@ahim-cohen.co.il";
const address = "הפועלים 20, באר שבע";
const directions = "https://www.google.com/maps/dir/?api=1&destination=" +
  encodeURIComponent(`האחים כהן, ${address}`);

export function ContactPage({ title }: { title: string }) {
  return (
    <main className={`wrap ${styles.page}`}>
      <nav className="crumbs" aria-label="מיקום באתר">
        <Link href="/">בית</Link>
        <span aria-hidden="true">/</span>
        <span className="now" aria-current="page">{title}</span>
      </nav>

      <div className={styles.grid}>
        <section className={styles.contact} aria-labelledby="contact-title">
          <h1 id="contact-title" className={`k ${styles.title}`}>{title}</h1>
          <p className={styles.intro}>נשמח לעזור בשאלות על מוצרים, מידות והזמנות.</p>
          <div className={styles.actions}>
            <a href={`tel:${phone}`} className={styles.action}>
              <span className={styles.icon}><IconPhone /></span>
              <span className={styles.actionText}>
                <span className={styles.actionLabel}>טלפון לסניף</span>
                <bdi className={styles.phone}>{phone}</bdi>
              </span>
              <span className={styles.arrow}><IconFwd /></span>
            </a>
            <a href={`mailto:${email}`} className={styles.action}>
              <span className={styles.icon} aria-hidden="true"><span className={styles.envelope} /></span>
              <span className={styles.actionText}>
                <span className={styles.actionLabel}>מייל להזמנות</span>
                <bdi className={styles.email}>{email}</bdi>
              </span>
              <span className={styles.arrow}><IconFwd /></span>
            </a>
          </div>
        </section>

        <section className={styles.branch} aria-labelledby="contact-branch">
          <div className={styles.photo}>
            <img
              src="/images/hero/workwear-wide-v3-800.webp"
              srcSet="/images/hero/workwear-wide-v3-480.webp 480w, /images/hero/workwear-wide-v3-800.webp 800w"
              sizes="(max-width: 750px) 92vw, 580px"
              width={800}
              height={533}
              fetchPriority="high"
              alt=""
            />
          </div>
          <div className={styles.branchDetails}>
            <div>
              <h2 id="contact-branch" className={`k ${styles.branchTitle}`}>סניף באר שבע</h2>
              <p className={styles.address}>{address}</p>
              <p className={styles.visit}>מוזמנים להגיע ולמדוד.</p>
            </div>
            <a className={styles.directions} href={directions} target="_blank" rel="noopener noreferrer">
              <IconPin />
              ניווט לסניף
            </a>
          </div>
        </section>
      </div>

      <nav className={styles.related} aria-label="קישורים לשירות לקוחות">
        <Link href="/info/faq"><span>שאלות נפוצות</span><IconFwd /></Link>
        <Link href="/business"><IconCase /><span>הזמנות לעסקים</span><IconFwd /></Link>
      </nav>
    </main>
  );
}
