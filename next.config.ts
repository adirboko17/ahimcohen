import path from "path";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";
import { HTML_LIMITED_BOT_UA_RE } from "next/dist/shared/lib/router/utils/is-bot";

// Keep the built-in crawler list and send these search agents metadata in <head> as well.
const htmlLimitedBots = new RegExp(
  `${HTML_LIMITED_BOT_UA_RE.source}|Googlebot|OAI-SearchBot|ChatGPT-User|Claude-SearchBot|Claude-User|PerplexityBot|Perplexity-User`,
  "i",
);

export default function nextConfig(phase: string): NextConfig {
  const development = phase === PHASE_DEVELOPMENT_SERVER;
  const compiler = process.env.TURBOPACK ? "turbopack" : "webpack";
  // Next sets PORT to the actual listening port before loading server config.
  // Never let two dev servers (or a production build) overwrite each other's
  // chunks and React client manifests, even when using different compilers.
  const port = process.env.PORT || "3000";
  return {
    reactStrictMode: true,
    distDir: process.env.NEXT_DIST_DIR || (development ? `.next-dev/${compiler}-${port}` : ".next"),
    images: { unoptimized: true },
    htmlLimitedBots,
    async headers() {
      return [{
        source: "/:section(account|checkout|search|hero-preview|loading-preview)/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex" }],
      }];
    },
    async redirects() {
      return [{
        source: "/admin/:section(orders|draft_orders)/:path*",
        destination: "https://admin.shopify.com/store/ahim-cohenn/:section/:path*",
        permanent: false,
      }];
    },
    outputFileTracingRoot: path.join(process.cwd()),
    outputFileTracingIncludes: { "/*": ["./.generated/catalog-bootstrap.json"] },
  };
}
