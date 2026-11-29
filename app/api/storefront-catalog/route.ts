import { storefrontCatalogBody } from "@/lib/storefront-catalog-data";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { body, version } = await storefrontCatalogBody();
  const requested = new URL(request.url).searchParams.get("v");
  // A versioned URL always has the same content, so browsers and the CDN can keep it.
  // Any other version is answered with the current catalog, uncached.
  const cacheControl = requested === version ? "public, max-age=31536000, immutable" : "no-store";
  return new Response(body, {
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": cacheControl, "X-Catalog-Version": version },
  });
}
