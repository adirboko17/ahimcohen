import type { MetadataRoute } from "next";
import { aiSearchCrawlers, storefrontUrl } from "@/lib/storefront-seo";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{
      userAgent: [...aiSearchCrawlers, "*"],
      allow: "/",
      disallow: ["/admin", "/api", "/newsletter/unsubscribe/"],
    }],
    sitemap: storefrontUrl("/sitemap.xml"),
  };
}
