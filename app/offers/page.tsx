import type { Metadata } from "next";
import { QuantityOffersView } from "@/components/QuantityOffersView";
import { readAdminStore } from "@/lib/admin/storage";
import { storefrontOfferSettings } from "@/lib/storefront-offers";

export const metadata: Metadata = {
  title: "המבצעים שלנו",
  description: "כל המבצעים של האחים כהן, כולל מוצרים במחיר מבצע ומבצעי כמות.",
};

export default async function Page() {
  return <QuantityOffersView showProductDiscounts {...storefrontOfferSettings(await readAdminStore())} />;
}
