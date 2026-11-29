import Link from "next/link";
import { IconBag, IconFwd, IconPin, IconTruck } from "@/components/icons";
import { DELIVERY_BUSINESS_DAYS, FREE_SHIPPING } from "@/lib/catalog";
import { fmt } from "@/lib/pricing";
import { branchAddress, branchDirections, supportEmail, supportPhone } from "@/lib/storefront-support";
import { SectionJump, SupportContact, supportMetadata, SupportPage } from "../_support/SupportPage";
import styles from "../_support/SupportPage.module.css";

const title = "משלוחים והחזרות";

export const metadata = supportMetadata(
  "shipping",
  title,
  "מידע על זמני משלוח ועלויות באתר האחים כהן, איסוף עצמי ללא עלות בבאר שבע, החלפת מידה, החזרת פריטים וביטול הזמנה.",
);

export default function ShippingPage() {
  return (
    <SupportPage
      title={title}
      intro="אפשר להזמין מהאחים כהן במשלוח עד הבית או לאסוף מהסניף בבאר שבע. כאן תוכלו לבדוק זמני אספקה ולפתוח בקשה להחלפה או החזרה."
      aside={
        <div className={styles.shippingOffer}>
          <span className={styles.heroIcon}><IconTruck /></span>
          <p>משלוח חינם בהזמנות מעל</p>
          <strong className="k"><bdi>{fmt(FREE_SHIPPING)}</bdi></strong>
          <span>לפי סכום ההזמנה לאחר הנחות</span>
        </div>
      }
    >
      <nav className={styles.shippingNav} aria-label="ניווט מהיר בעמוד">
        <SectionJump href="#delivery"><IconTruck /> משלוח עד הבית</SectionJump>
        <SectionJump href="#pickup"><IconPin /> איסוף עצמי</SectionJump>
        <SectionJump href="#returns"><IconBag /> החלפות והחזרות</SectionJump>
      </nav>

      <div className={styles.shippingGrid}>
        <section id="delivery" className={`${styles.shippingCard} ${styles.anchor}`} aria-labelledby="delivery-title">
          <h2 id="delivery-title" className={styles.sectionHeading}>
            <span className={styles.sectionIcon}><IconTruck /></span>
            משלוח עד הבית
          </h2>
          <dl className={styles.deliveryDetails}>
            <div>
              <dt>זמן אספקה</dt>
              <dd>עד {DELIVERY_BUSINESS_DAYS} ימי עסקים, אלא אם הוצג מועד אחר לפני הקנייה.</dd>
            </div>
            <div>
              <dt>עלות משלוח</dt>
              <dd>בהזמנות שאינן זכאיות למשלוח חינם, המחיר נקבע לפי כתובת המשלוח ומוצג בקופה לפני התשלום.</dd>
            </div>
          </dl>
          <Link className={styles.textLink} href="/account">לבדיקת הזמנה באזור האישי <IconFwd /></Link>
        </section>

        <section id="pickup" className={`${styles.shippingCard} ${styles.anchor}`} aria-labelledby="pickup-title">
          <h2 id="pickup-title" className={styles.sectionHeading}>
            <span className={styles.sectionIcon}><IconPin /></span>
            איסוף עצמי בבאר שבע
          </h2>
          <dl className={styles.deliveryDetails}>
            <div>
              <dt>כתובת האיסוף</dt>
              <dd>האחים כהן, {branchAddress}. האיסוף ללא עלות.</dd>
            </div>
            <div>
              <dt>לפני שמגיעים</dt>
              <dd>המתינו להודעה שההזמנה מוכנה לאיסוף והביאו את מספר ההזמנה. אפשר להגיע לסניף למדוד לפני הקנייה.</dd>
            </div>
          </dl>
          <a className={styles.textLink} href={branchDirections} target="_blank" rel="noreferrer">ניווט לסניף <IconFwd /></a>
        </section>
      </div>

      <section id="returns" className={`${styles.shippingCard} ${styles.returns} ${styles.anchor}`} aria-labelledby="returns-title">
        <h2 id="returns-title" className={styles.sectionHeading}>
          <span className={styles.sectionIcon}><IconBag /></span>
          החלפות והחזרות
        </h2>
        <p className={styles.returnsIntro}>המידה לא מתאימה או שהגיע פריט שגוי או פגום? כך פותחים בקשת החלפה או החזרה.</p>

        <ol className={styles.returnSteps} role="list">
          <li>
            <h3>מכינים את פרטי ההזמנה</h3>
            <p>הכינו את מספר ההזמנה, פרטי הפריט והמידה הרצויה אם אתם מבקשים החלפה. שמרו על התוויות ועל הפריט ללא שימוש.</p>
          </li>
          <li>
            <h3>פונים לשירות הלקוחות</h3>
            <p>פנו בטלפון <a href={`tel:${supportPhone}`}><bdi>{supportPhone}</bdi></a> או <a href={`mailto:${supportEmail}`}>במייל לצוות ההזמנות</a>. אם יש פגם או שהגיע פריט אחר, תארו מה קרה וצרפו תמונה אם אפשר.</p>
          </li>
          <li>
            <h3>מתאמים את ההמשך</h3>
            <p>צוות השירות יבדוק את הבקשה ויעדכן איך להחזיר את הפריט או להחליף אותו. זמינות מידה חלופית תלויה במלאי.</p>
          </li>
        </ol>

        <div className={styles.policyNote}>
          <p><strong>לביטול הזמנה</strong>, מסרו <Link href="/info/terms#cancellation">הודעת ביטול עסקה</Link> לפי ההנחיות בתקנון. לפריט שהודפס או נרקם במיוחד עבורכם עשויים לחול <Link href="/info/terms#custom">תנאי ביטול של הזמנה בהתאמה אישית</Link>.</p>
        </div>
      </section>

      <SupportContact title="צריכים עזרה עם הזמנה?">
        הכינו את מספר ההזמנה ונוכל לבדוק מה מצבה ולעזור בהחלפה או בהחזרה.
      </SupportContact>

      <Link className={`${styles.textLink} ${styles.relatedLink}`} href="/info/faq">לשאלות נפוצות על קנייה באתר <IconFwd /></Link>
    </SupportPage>
  );
}
