import { CATS, PRODUCTS, productsInCategory as staticProductsInCategory, type Category, type Product } from "./catalog";
import { canonicalBrandName, catalogBrands, type Brand } from "./brands";
import { emptyColorMappings, type ColorMappings } from "./color-families";

/** Brand data for the whole catalog, so pages that only carry their own products still list every brand. */
export type BrandDirectory = { brands: Brand[]; counts: [name: string, count: number][] };

export type CatalogView = {
  brands: Brand[];
  /** Product count per brand name across the complete catalog. */
  brandCounts: ReadonlyMap<string, number>;
  brand: (name?: string) => Brand | undefined;
  categories: Category[];
  products: Product[];
  colorMappings: ColorMappings;
  product: (id: string) => Product | undefined;
  category: (id: string) => Category | undefined;
  productsInCategory: (id: string) => Product[];
  /** False while only the current page's products are available. */
  ready: boolean;
};

type ViewOptions = {
  colorMappings?: ColorMappings;
  directory?: BrandDirectory;
  ready?: boolean;
  /** Resolves ids that are not part of these products. */
  fallback?: (id: string) => Product | undefined;
  legacy?: boolean;
};

const brandLookup = (brands: Brand[]) => {
  const byName = new Map(brands.map(brand => [brand.name.toLowerCase(), brand]));
  return (name?: string) => byName.get(canonicalBrandName(name)?.toLowerCase() ?? "");
};

export function brandDirectory(allProducts: Product[]): BrandDirectory {
  const products = allProducts.filter(product => !product.bundleSourceId);
  const brands = catalogBrands(products);
  const brand = brandLookup(brands);
  const counts = new Map<string, number>();
  for (const product of products) {
    const name = brand(product.brand)?.name;
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return { brands, counts: [...counts] };
}

export function makeView(categories: Category[], allProducts: Product[], options: ViewOptions = {}): CatalogView {
  const { colorMappings = emptyColorMappings, directory = brandDirectory(allProducts), ready = true, fallback, legacy = false } = options;
  const byProduct = new Map(allProducts.map(product => [product.id, product]));
  const products = allProducts.filter(product => !product.bundleSourceId);
  const byCategory = new Map(categories.map(category => [category.id, category]));
  return {
    brands: directory.brands,
    brandCounts: new Map(directory.counts),
    brand: brandLookup(directory.brands),
    categories,
    products,
    colorMappings,
    product: id => byProduct.get(id) ?? fallback?.(id),
    category: id => byCategory.get(id),
    productsInCategory: id =>
      legacy ? staticProductsInCategory(id) : products.filter(product => (product.cats ?? [product.cat]).includes(id)),
    ready,
  };
}

export const staticView = makeView(CATS, PRODUCTS, { legacy: true });
