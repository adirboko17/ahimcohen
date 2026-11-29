"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Category, Product } from "./catalog";
import { unpackCatalog, type CatalogWire } from "./catalog-wire";
import { makeView, staticView, type BrandDirectory, type CatalogView } from "./catalog-view";
import { emptyColorMappings, type ColorMappings } from "./color-families";

export type { CatalogView } from "./catalog-view";
export type CatalogSnapshot = {
  categories: Category[];
  products: Product[];
};

type Loader = {
  /** Start loading the complete catalog now instead of when the browser is idle. */
  request: () => void;
  /** Make a page's products available to the cart, quick-add and analytics outside that page. */
  register: (products: Product[]) => void;
};

const Ctx = createContext<CatalogView | null>(null);
const LoaderCtx = createContext<Loader | null>(null);

const fullCatalogs = new Map<string, Promise<Product[]>>();

async function fetchCatalog(version: string): Promise<Product[]> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(`/api/storefront-catalog?v=${encodeURIComponent(version)}`);
      if (!response.ok) throw new Error(`Catalog request failed (${response.status})`);
      return unpackCatalog(await response.json() as CatalogWire).products;
    } catch (error) {
      if (attempt === 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
    }
  }
}

function loadCatalog(version: string) {
  let pending = fullCatalogs.get(version);
  if (!pending) {
    pending = fetchCatalog(version);
    pending.catch(() => fullCatalogs.delete(version));
    fullCatalogs.set(version, pending);
  }
  return pending;
}

export function CatalogProvider({ categories, directory, version, colorMappings = emptyColorMappings, children }: {
  categories: Category[]; directory: BrandDirectory; version: string; colorMappings?: ColorMappings; children: React.ReactNode;
}) {
  const [full, setFull] = useState<{ version: string; products: Product[] } | null>(null);
  const [seeded, setSeeded] = useState<ReadonlyMap<string, Product>>(new Map());
  const [requested, setRequested] = useState(false);
  const [failures, setFailures] = useState(0);

  useEffect(() => {
    if (full?.version === version || failures > 4) return;
    let active = true;
    let retry: number | undefined;
    const load = () => loadCatalog(version).then(
      (products) => { if (active) setFull({ version, products }); },
      (error) => {
        console.error("Could not load the complete catalog", error);
        if (active) retry = window.setTimeout(() => setFailures((count) => count + 1), 15_000);
      },
    );
    if (requested || failures) {
      void load();
      return () => { active = false; window.clearTimeout(retry); };
    }
    // Let the page finish rendering and become interactive first.
    const idle = window.requestIdleCallback?.(() => void load(), { timeout: 3000 });
    const timer = idle === undefined ? window.setTimeout(() => void load(), 1500) : undefined;
    return () => {
      active = false;
      window.clearTimeout(retry);
      if (idle !== undefined) window.cancelIdleCallback(idle);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [version, full?.version, requested, failures]);

  const request = useCallback(() => setRequested(true), []);
  const register = useCallback((products: Product[]) => {
    setSeeded((current) => {
      if (products.every((product) => current.get(product.id) === product)) return current;
      const next = new Map(current);
      for (const product of products) next.set(product.id, product);
      return next;
    });
  }, []);
  const loader = useMemo(() => ({ request, register }), [request, register]);

  const view = useMemo(() => full
    ? makeView(categories, full.products, { colorMappings, directory })
    : makeView(categories, [...seeded.values()], { colorMappings, directory, ready: false }),
  [categories, full, seeded, colorMappings, directory]);

  return <LoaderCtx.Provider value={loader}><Ctx.Provider value={view}>{children}</Ctx.Provider></LoaderCtx.Provider>;
}

/**
 * Products a page renders, chosen on the server from the complete catalog.
 * Until the complete catalog loads, components below read only these, so the
 * server HTML and the first browser render match exactly.
 */
export function CatalogSeed({ catalog, children }: { catalog: CatalogWire; children: React.ReactNode }) {
  const parent = useContext(Ctx) ?? staticView;
  const loader = useContext(LoaderCtx);
  const products = useMemo(() => unpackCatalog(catalog).products, [catalog]);
  useEffect(() => { loader?.register(products); }, [loader, products]);
  const view = useMemo(() => parent.ready ? parent : makeView(parent.categories, products, {
    colorMappings: parent.colorMappings,
    directory: { brands: parent.brands, counts: [...parent.brandCounts] },
    fallback: parent.product,
    ready: false,
  }), [parent, products]);
  return <Ctx.Provider value={view}>{children}</Ctx.Provider>;
}

export function useCatalog(): CatalogView {
  return useContext(Ctx) ?? staticView;
}

/** For views that need every product (search, cart restore, order history). */
export function useCompleteCatalog(enabled = true) {
  const loader = useContext(LoaderCtx);
  useEffect(() => { if (enabled) loader?.request(); }, [enabled, loader]);
  return useCatalog();
}

/** Returns a callback that starts loading the complete catalog, e.g. when search opens. */
export function useCatalogPreload() {
  const loader = useContext(LoaderCtx);
  const ref = useRef(loader);
  ref.current = loader;
  return useCallback(() => ref.current?.request(), []);
}
