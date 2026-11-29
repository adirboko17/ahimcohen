import { forwardShopifyRoute } from "@/lib/shopify/storefront-routes";

// Folders starting with "_" are private in the App Router; %5F serves /__shopify/*,
// where Shopify's perf-kit script posts its storefront beacons.
export const POST = forwardShopifyRoute;
