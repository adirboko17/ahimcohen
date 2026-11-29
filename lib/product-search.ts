import type { Category, Product } from "./catalog";

type SearchHit = { product: Product; color?: string; size?: string; image?: string; sku?: string };

const normalize = (text: string) => text.toLowerCase().replace(/[\s·–—-]+/gu, " ").trim();

export function searchCatalogProducts(products: Product[], category: (id: string) => Category | undefined, query: string): SearchHit[] {
  const term = normalize(query);
  if (!term) return [];
  const exact: SearchHit[] = [];
  const others: SearchHit[] = [];
  const skuQuery = query.trim().toLowerCase();
  for (const product of products) {
    const choices = product.choices ?? [];
    const matching = choices.filter(v => v.sku?.toLowerCase() === skuQuery);
    if (matching.length) {
      const [first] = matching;
      const color = matching.every(v => v.color === first.color) ? first.color : undefined;
      exact.push({ product, color, size: matching.length === 1 ? first.size : undefined,
        image: color ? first.image : undefined, sku: first.sku });
      continue;
    }
    const name = normalize(product.name);
    if (name === term) { exact.push({ product }); continue; }
    if (product.colorGalleries && !name.includes(term)) {
      const base = normalize(product.name.split(" · דגם ")[0]);
      const color = product.colors.find(c => normalize(base + " " + c).includes(term) || normalize(product.name + " " + c).includes(term));
      if (color) {
        const hits = normalize(base + " " + color) === term ? exact : others;
        hits.push({ product, color, image: product.colorGalleries[color]?.[0] });
        continue;
      }
    }
    const fields = [product.name, product.sku, product.brand, category(product.cat)?.name, product.sub, ...(product.std ?? [])];
    if (normalize(fields.join(" ")).includes(term)) others.push({ product });
  }
  return [...exact, ...others];
}
