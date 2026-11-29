import type { Metadata } from "next";
import { BusinessView } from "@/components/BusinessView";
import { storefrontCanonical } from "@/lib/storefront-seo";

export const metadata: Metadata = {
  title: "הזמנות לעסקים",
  description: "הצעת מחיר לבגדי עבודה לצוותים ולעסקים, כולל הדפסת לוגו ורקמה לפי פריטים, כמויות ומידות.",
  alternates: storefrontCanonical("/business"),
};

export default function Page() {
  return <BusinessView />;
}
