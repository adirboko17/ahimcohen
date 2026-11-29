import Link from "next/link";
import { IconBag, IconCase, IconFwd, IconPin, IconTag, IconTruck } from "@/components/icons";
import { DELIVERY_BUSINESS_DAYS, FREE_SHIPPING } from "@/lib/catalog";
import { fmt } from "@/lib/pricing";
import { branchAddress, supportPhone } from "@/lib/storefront-support";
import { SectionJump, SupportContact, supportMetadata, SupportPage } from "../_support/SupportPage";
import styles from "../_support/SupportPage.module.css";

const title = "שאלות נפוצות";

export const metadata = supportMetadata(
  "faq",
  "שאלות נפוצות על בגדי עבודה ונעלי בטיחות",
  "תשובות על קנייה באתר האחים כהן, מדידת בגדי עבודה ונעלי בטיחות בבאר שבע, מבצעי כמות, משלוחים, החלפת מידה והזמנת ביגוד עם לוגו לצוותים.",
);

const topics = [
  {
    id: "products-and-sizing",
    title: "מוצרים ומידות",
    Icon: IconTag,
    questions: [
      {
        question: "איפה אפשר לקנות ולמדוד בגדי עבודה ונעלי בטיחות בבאר שבע?",
        answer: <>בחנות האחים כהן ברחוב {branchAddress}, אפשר למדוד בגדי עבודה ונעלי עבודה לפני הקנייה. אם אתם מגיעים במיוחד בשביל דגם או מידה מסוימים, אפשר לברר זמינות בטלפון <a href={`tel:${supportPhone}`}><bdi>{supportPhone}</bdi></a>. <Link href="/info/contact">פרטי הסניף והגעה</Link>.</>,
      },
      {
        question: "איך בוחרים מידה כשמזמינים בגדי עבודה או נעליים באתר?",
        answer: <>בעמוד המוצר בוחרים מתוך המידות הזמינות לדגם ולצבע הרצויים. המידה עשויה להשתנות בין מותגים ודגמים. אם יש טבלת מידות בדף המוצר, השוו אליה את המידות שלכם. אם אתם בין מידות, <Link href="/info/contact">פנו אלינו עם שם הדגם</Link> ונעזור לכם לבחור.</>,
      },
      {
        question: "איך מוצאים נעלי בטיחות לפי התקן הדרוש בעבודה?",
        answer: <>בדקו מהו התקן שדורש מקום העבודה, ואז חפשו אותו במפרט של הדגם. בקטגוריית <Link href={{ pathname: "/c/shoes", query: { sub: "נעלי בטיחות" } }}>נעלי בטיחות</Link> אפשר לעיין בדגמים ולהשוות את הסימונים שמופיעים בעמודי המוצרים, למשל S3 או ESD.</>,
      },
    ],
  },
  {
    id: "orders-and-offers",
    title: "הזמנות ומבצעי כמות",
    Icon: IconBag,
    questions: [
      {
        question: "אפשר להזמין גם פריט אחד?",
        answer: <>כן. מוצרים שנמכרים כיחידה אפשר להזמין גם בכמות של פריט אחד, למשל חולצת עבודה אחת או זוג נעליים. במוצרים שנמכרים כמארז, מספר היחידות מופיע בעמוד המוצר.</>,
      },
      {
        question: "איך עובד מבצע כמות, ואפשר לשלב בו צבעים ומידות?",
        answer: <>בוחרים את הפריטים והכמות שמופיעים בתנאי המבצע, והמחיר מתעדכן בסל כשמגיעים לכמות הנדרשת. אפשר לשלב צבעים ומידות מתוך האפשרויות שכלולות באותו מבצע. בדקו בסל שהמחיר התעדכן לפני התשלום. <Link href="/quantity-offers">למבצעי הכמות</Link>.</>,
      },
      {
        question: "איפה אפשר לבדוק מה מצב ההזמנה שלי?",
        answer: <>היכנסו ל<Link href="/account">אזור האישי</Link> עם כתובת המייל ששימשה להזמנה ובדקו את היסטוריית ההזמנות. אם ההזמנה לא מופיעה או שצריך עדכון נוסף, <Link href="/info/contact">פנו לשירות הלקוחות</Link> עם מספר ההזמנה.</>,
      },
    ],
  },
  {
    id: "shipping-and-returns",
    title: "משלוחים, איסוף והחזרות",
    Icon: IconTruck,
    questions: [
      {
        question: "כמה עולה משלוח וכמה זמן הוא לוקח?",
        answer: <>משלוח עד הבית חינם בהזמנות מעל {fmt(FREE_SHIPPING)} לאחר הנחות. עלות משלוח בתשלום מוצגת בקופה לפי היעד. זמן האספקה הוא עד {DELIVERY_BUSINESS_DAYS} ימי עסקים, אלא אם הוצג מועד אחר לפני הקנייה. <Link href="/info/shipping#delivery">לפרטי המשלוח</Link>.</>,
      },
      {
        question: "אפשר להזמין באתר ולאסוף מהחנות בבאר שבע?",
        answer: <>כן. אפשר לאסוף את ההזמנה ללא עלות מסניף האחים כהן ברחוב {branchAddress}. <Link href="/info/shipping#pickup">לפרטי האיסוף העצמי</Link>.</>,
      },
      {
        question: "מה עושים אם המידה לא מתאימה, או אם הגיע פריט שגוי או פגום?",
        answer: <>פנו אלינו עם מספר ההזמנה והפריט שברצונכם להחליף או להחזיר. אם הגיע פריט שגוי או פגום, תארו את הבעיה וצרפו תמונה אם אפשר. <Link href="/info/shipping#returns">כך פותחים בקשת החלפה או החזרה</Link>.</>,
      },
      {
        question: "איך מבטלים הזמנה שבוצעה באתר?",
        answer: <>כדי לבטל הזמנה, מסרו הודעת ביטול לשירות הלקוחות. תוכלו לפנות בטלפון או במייל. מספר ההזמנה יעזור לנו לאתר את הרכישה. <Link href="/info/terms#cancellation">לדרכי מסירת הודעת ביטול ולתנאים</Link>.</>,
      },
    ],
  },
  {
    id: "business-orders",
    title: "הזמנות לעסקים ומיתוג",
    Icon: IconCase,
    questions: [
      {
        question: "אפשר להזמין בגדי עבודה עם לוגו לחברה או לצוות?",
        answer: <>כן. האחים כהן מציעים הדפסת לוגו ורקמה על בגדי עבודה לצוותים. בטופס <Link href="/business">הזמנות לעסקים</Link> אפשר לבחור פריטים, לציין כמויות ומידות ולצרף לוגו לבקשת הצעת מחיר.</>,
      },
      {
        question: "מה כדאי לכלול בבקשה להצעת מחיר לביגוד ממותג?",
        answer: <>כתבו אילו פריטים דרושים, כמה יחידות בכל מידה או צבע, ואיפה תרצו למקם את הלוגו, למשל בחזית או בגב. צרפו קובץ לוגו ותאריך יעד אם יש. מחיר ומועד אספקה להזמנה ממותגת מתואמים במסגרת הצעת המחיר.</>,
      },
    ],
  },
];

export default function FaqPage() {
  return (
    <SupportPage
      title={title}
      intro="איך בוחרים נעלי בטיחות, מזמינים בגדי עבודה לצוות או מחליפים מידה? כאן תמצאו תשובות לשאלות על קנייה באתר האחים כהן ובחנות בבאר שבע."
      aside={
        <div className={styles.quickLinks}>
          <span className={styles.heroIcon}><IconPin /></span>
          <p>מתלבטים במידה?</p>
          <Link href="/info/contact"><span>אפשר להגיע לסניף ולמדוד</span><IconFwd /></Link>
          <Link href="/info/shipping"><span>משלוחים והחזרות</span><IconFwd /></Link>
        </div>
      }
    >
      <div className={styles.faqLayout}>
        <nav className={styles.faqIndex} aria-labelledby="faq-index-title">
          <h2 id="faq-index-title">מצאו תשובה לפי נושא</h2>
          <ul>
            {topics.map(({ id, title }) => <li key={id}><SectionJump href={`#${id}`}>{title}</SectionJump></li>)}
          </ul>
        </nav>

        <div className={styles.faqTopics}>
          {topics.map(({ id, title, Icon, questions }) => (
            <section className={styles.anchor} id={id} key={id} aria-labelledby={`${id}-title`}>
              <h2 id={`${id}-title`} className={styles.sectionHeading}>
                <span className={styles.sectionIcon}><Icon /></span>
                {title}
              </h2>
              <div className={styles.questions}>
                {questions.map(({ question, answer }, index) => (
                  <details key={question} open={id === "products-and-sizing" && index === 0}>
                    <summary>
                      <span>{question}</span>
                      <span className={styles.toggle} aria-hidden="true" />
                    </summary>
                    <p className={styles.answer}>{answer}</p>
                  </details>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>

      <SupportContact title="לא מצאתם תשובה?">
        דברו איתנו על מידה, מוצר או הזמנה מהאתר.
      </SupportContact>
    </SupportPage>
  );
}
