import Link from "next/link";
import { IconFwd } from "@/components/icons";
import type { legalPolicy } from "./legal-content";
import styles from "./LegalPage.module.css";

type Policy = NonNullable<ReturnType<typeof legalPolicy>>;

export function LegalPage({ policy }: { policy: Policy }) {
  return (
    <main className={`wrap ${styles.page}`}>
      <nav className="crumbs" aria-label="מיקום באתר">
        <Link href="/">בית</Link>
        <span aria-hidden="true">/</span>
        <span className="now" aria-current="page">{policy.title}</span>
      </nav>

      <header className={styles.hero}>
        <div>
          <h1 className={`k ${styles.title}`}>{policy.title}</h1>
          <p>{policy.description}</p>
        </div>
        <a className={styles.primary} href={`#${policy.actionId}`}>
          {policy.actionLabel}
          <IconFwd />
        </a>
      </header>

      <div className={styles.layout}>
        <nav className={styles.contents} aria-labelledby="policy-contents">
          <h2 id="policy-contents">בעמוד זה</h2>
          <ul>
            {policy.sections.map(({ id, title }) => (
              <li key={id}>
                <a href={`#${id}`}>{title}<IconFwd /></a>
              </li>
            ))}
          </ul>
        </nav>

        <div className={styles.text}>
          {policy.sections.map(({ id, title, body }) => (
            <section
              key={id}
              id={id}
              tabIndex={-1}
              className={id === policy.actionId ? styles.highlight : styles.section}
              aria-labelledby={`${id}-heading`}
            >
              <h2 id={`${id}-heading`}>{title}</h2>
              {body}
            </section>
          ))}
          <p className={styles.updated}>עודכן ב־<time dateTime="2026-11-29">29 בנובמבר 2026</time></p>
        </div>
      </div>
    </main>
  );
}
