export type SupplierIssueKind = "system" | "variants" | "options" | "unavailable" | "shopify" | "link" | "unsupported" | "other";

export type SupplierIssueReason = {
  kind: SupplierIssueKind;
  title: string;
  detail: string;
  next: string;
  technical: string;
};

export const supplierIssueLabels: Record<SupplierIssueKind, string> = {
  system: "תקלה זמנית במערכת",
  variants: "מידות או צבעים השתנו אצל הספק",
  options: "מידות או צבעים לא ברורים אצל הספק",
  unavailable: "המוצר לא זמין אצל הספק",
  shopify: "Shopify טרם אישרה עדכון",
  link: "הקישור לספק לא אומת",
  unsupported: "סוג מוצר שלא נתמך",
  other: "סיבות אחרות",
};

const reasons: { kind: SupplierIssueKind; match: RegExp; detail: string; next: string }[] = [
  {
    kind: "shopify",
    match: /^Shopify טרם אישרה/,
    detail: "המלאי נשלח ל־Shopify, אבל בזמן הבדיקה האתר עוד לא הציג את העדכון. בדרך כלל זה מסתדר לבד תוך כמה דקות.",
    next: "לחצו על „סרוק שוב”. אם הבדיקה עוברת, המוצר יחזור לעדכון אוטומטי.",
  },
  {
    kind: "variants",
    match: /רשימת הווריאציות השתנתה|וריאציה מקושרת חסרה|רשימת הווריאציות של הספק חלקית|מספר הווריאציות|חסרה וריאציה מקושרת|אינם תואמים לווריאציה|התאמת הווריאציות|רשימת התמונות או הווריאציות/,
    detail: "מאז שהמוצר יובא, הספק הוסיף, הסיר או שינה מידות או צבעים. בסריקה הקודמת המערכת עצרה במקרה כזה. עכשיו היא מעדכנת את השינויים אוטומטית: מידה או צבע חדשים נוספים עם המחיר שלכם, ומידה שהספק כבר לא מציג מסומנת „אזל” ותחזור לבד אם הספק יחזיר אותה.",
    next: "לחצו על „סרוק שוב ואשר” והשינויים מהספק יתעדכנו גם אצלכם.",
  },
  {
    kind: "options",
    match: /צבע או מידה|הצבעים והאפשרויות|אותו שילוב|שילובים ייחודיים|וריאציה כפולה|לזהות צבע ומידה|חסר פירוט לווריאציה|קבוצת הצבעים/,
    detail: "אצל הספק יש מידה או צבע בלי שם ברור, או שאותו שילוב של צבע ומידה מופיע פעמיים. לכן אי אפשר לדעת לאיזו מידה שייך המלאי.",
    next: "בדקו את המוצר בדף הספק. אם הספק תיקן את הנתונים, סרקו שוב. אם לא, אפשר להסיר את המוצר מהרשימה.",
  },
  {
    kind: "unavailable",
    match: /HTTP 404|לא מוצע למכירה|אזלו מהמלאי|קבוצת הדגם חסרה|אינו חבר בקבוצת הדגם|לא נשארו מידות|הוריד את כל הצבעים|הספק הוריד את המוצר/,
    detail: "הספק הוריד את המוצר מהאתר שלו, או שכל המידות אזלו. מעכשיו המערכת מסמנת מוצר כזה „אזל” בכל המידות אוטומטית, בלי לעצור לבדיקה, ומחזירה אותו למכירה כשהספק מחזיר אותו.",
    next: "לחצו על „סרוק שוב ואשר”: המוצר יסומן „אזל” בכל המידות וירד מהרשימה.",
  },
  {
    kind: "link",
    match: /לא ניתן לאמת את הקישור|זהות המוצר|זהות עמוד הצבע/,
    detail: "המוצר ב־Shopify כבר לא תואם בבירור למוצר אצל הספק, ולכן לא מעדכנים אותו אוטומטית.",
    next: "פתחו את פרטי המוצר ובדקו שזה אותו מוצר כמו בדף הספק.",
  },
  {
    kind: "unsupported",
    match: /סוג המוצר/,
    detail: "הספק מגדיר את המוצר כסוג מיוחד (למשל ערכה או מוצר מקובץ). הייבוא האוטומטי תומך רק במוצר רגיל או במוצר עם מידות וצבעים.",
    next: "אם רוצים למכור את המוצר, צריך להוסיף אותו ידנית. אחרת, הסירו אותו מהרשימה.",
  },
];

export function explainSupplierIssue(message: string): SupplierIssueReason {
  if (!/[\u0590-\u05FF]/.test(message)) return {
    kind: "system", title: supplierIssueLabels.system, technical: message,
    detail: "הבדיקה נכשלה בגלל תקלה טכנית אצלנו בזמן הסריקה, לא בגלל בעיה במוצר. המוצר עצמו לא השתנה.",
    next: "לחצו על „סרוק שוב”. ברוב המקרים המוצר יחזור לעדכון אוטומטי ויירד מהרשימה.",
  };
  const reason = reasons.find(item => item.match.test(message));
  if (reason) return { kind: reason.kind, title: supplierIssueLabels[reason.kind], detail: reason.detail, next: reason.next, technical: message };
  return {
    kind: "other", title: "הבדיקה האוטומטית לא עברה", technical: message, detail: message,
    next: "פתחו את פרטי המוצר ובדקו אותו מול דף הספק, ואז סרקו שוב או הסירו מהרשימה.",
  };
}
