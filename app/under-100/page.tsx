import type { Metadata } from "next";
import { Under100Listing } from "@/components/Under100";
import { storefrontCanonical } from "@/lib/storefront-seo";

export const metadata: Metadata = {
  title: "כל המוצרים עד 100 ₪",
  description: "בגדי עבודה, אביזרים וציוד נבחר במחיר של עד 100 ₪ באחים כהן.",
  alternates: storefrontCanonical("/under-100"),
};

export default function Page() {
  return <Under100Listing />;
}
