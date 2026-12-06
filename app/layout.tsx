import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Assistant, Karantina } from "next/font/google";
import { Shell } from "@/components/Shell";
import { StorefrontScripts, StorefrontViews } from "@/components/StorefrontAnalytics";
import { shopDomain } from "@/lib/shopify/config";
import { PageLoading } from "@/components/PageLoading";
import { StructuredData } from "@/components/StructuredData";
import { CatalogProvider } from "@/lib/catalog-context";
import { StoreProvider } from "@/lib/store";
import { loadStorefront, storefrontCatalogBody } from "@/lib/storefront-catalog-data";
import { customerAuthConfig } from "@/lib/customer-auth-config";
import { publicCartRewards } from "@/lib/cart-rewards";
import { FREE_SHIPPING } from "@/lib/catalog";
import { storefrontIdentity, storefrontOrigin } from "@/lib/storefront-seo";
import "./globals.css";

const assistant = Assistant({
  subsets: ["hebrew", "latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-assistant",
  display: "swap",
});

const karantina = Karantina({
  subsets: ["hebrew", "latin"],
  weight: ["400", "700"],
  variable: "--font-display",
  display: "swap",
});

export const maxDuration = 60;

export const metadata: Metadata = {
  metadataBase: new URL(storefrontOrigin),
  title: {
    default: "האחים כהן | בגדי עבודה ונעלי בטיחות",
    template: "%s | האחים כהן",
  },
  description: "ביגוד ומיגון לעבודה בבאר שבע. לקנייה של פריט אחד או להזמנה ממותגת לכל הצוות - מאותו קטלוג, באותם מחירים.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Render on request without disabling the catalog's persistent Data Cache.
  await connection();
  return (
    <html lang="he" dir="rtl" className={`${assistant.variable} ${karantina.variable}`}>
      <head>
        <StructuredData data={storefrontIdentity} />
        <StorefrontScripts domain={shopDomain()} shopId={process.env.SHOPIFY_ANALYTICS_SHOP_ID || "86340174130"} />
      </head>
      <body>
        <Suspense fallback={<PageLoading />}>
          <ShopLayout>{children}</ShopLayout>
        </Suspense>
      </body>
    </html>
  );
}

async function ShopLayout({ children }: { children: React.ReactNode }) {
  const [{ admin, categories, directory }, { version }] = await Promise.all([loadStorefront(), storefrontCatalogBody()]);
  return (
    <CatalogProvider categories={categories} directory={directory} version={version} colorMappings={admin.colorMappings}>
      <StoreProvider customerAuth={customerAuthConfig()} cartRewards={publicCartRewards(admin.cartRewards, FREE_SHIPPING)}>
        <StorefrontViews />
        <Shell>{children}</Shell>
      </StoreProvider>
    </CatalogProvider>
  );
}
