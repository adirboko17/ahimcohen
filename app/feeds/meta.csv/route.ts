import { applyAdminProducts } from "@/lib/admin/commerce";
import { readAdminStore } from "@/lib/admin/storage";
import { metaCatalogCsv } from "@/lib/meta-catalog";
import { loadStorefrontCatalog } from "@/lib/shopify/storefront-catalog";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [catalog, store] = await Promise.all([loadStorefrontCatalog(true), readAdminStore()]);
    const csv = metaCatalogCsv({
      products: applyAdminProducts(catalog.products, store),
      categories: catalog.categories,
    });
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Cache-Control": "public, max-age=0, s-maxage=900, stale-while-revalidate=300",
        "X-Robots-Tag": "noindex",
      },
    });
  } catch {
    // A failed download leaves the last successful Meta import in place.
    return new Response("Catalog temporarily unavailable", { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
