import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { IconBack, IconFwd, IconPhone } from "@/components/icons";
import { supportPhone } from "@/lib/storefront-support";
import { storefrontCanonical } from "@/lib/storefront-seo";
import styles from "./SupportPage.module.css";

export function supportMetadata(slug: "faq" | "shipping", title: string, description: string): Metadata {
  return {
    title,
    description,
    alternates: storefrontCanonical(`/info/${slug}`),
  };
}

export function SupportPage({ title, intro, aside, children }: {
  title: string;
  intro: string;
  aside: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className={`wrap-s ${styles.page}`}>
      <nav aria-label="מיקום באתר">
        <ol className={`crumbs ${styles.crumbs}`} itemScope itemType="https://schema.org/BreadcrumbList">
          <li itemProp="itemListElement" itemScope itemType="https://schema.org/ListItem">
            <Link href="/" itemProp="item"><span itemProp="name">בית</span></Link>
            <meta itemProp="position" content="1" />
          </li>
          <li aria-hidden="true"><IconFwd /></li>
          <li className="now" aria-current="page" itemProp="itemListElement" itemScope itemType="https://schema.org/ListItem">
            <span itemProp="name">{title}</span>
            <meta itemProp="position" content="2" />
          </li>
        </ol>
      </nav>

      <header className={styles.hero}>
        <div className={styles.heroCopy}>
          <h1 className="k">{title}</h1>
          <p>{intro}</p>
        </div>
        <div className={styles.heroAside}>{aside}</div>
      </header>

      {children}
    </main>
  );
}

export function SupportContact({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.contact}>
      <div className={styles.contactCopy}>
        <span className={styles.sectionIcon}><IconPhone /></span>
        <div>
          <h2>{title}</h2>
          <p>{children}</p>
        </div>
      </div>
      <div className={styles.contactActions}>
        <a className={styles.callButton} href={`tel:${supportPhone}`}><bdi>{supportPhone}</bdi></a>
        <Link className={styles.textLink} href="/info/contact">לכל פרטי הקשר <IconFwd /></Link>
      </div>
    </section>
  );
}

export function SectionJump({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className={styles.sectionJump}>
      <span>{children}</span>
      <span className={styles.downArrow}><IconBack /></span>
    </a>
  );
}
