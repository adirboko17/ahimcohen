"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { pickVariant } from "./catalog";
import { useCartAnalytics } from "@/components/StorefrontAnalytics";
import { useCatalog, useCatalogPreload } from "./catalog-context";
import { mergeCartLines } from "./cart-selection";
import { productSizeOptions, sizeLabel } from "./sizes";
import { productColorIndex } from "./product-selection";
import { updateCartSelection, updateCartUnitSelection } from "./cart-selection";
import { useCartQuote } from "./use-cart-quote";
import { useCheckoutReturn } from "./use-checkout-return";
import { useCustomerAuth, type CustomerAuthConfig } from "./use-customer-auth";
import { lockPageScroll } from "./page-scroll-lock";
import { cartMath, checkoutUnit } from "./pricing";
import { eligibleGiftIds, giftLineKey, type PublicCartRewards } from "./cart-rewards";
import type { AddItem, CartLine } from "./types";

type Sheet = null | "quick";

type Store = {
  cart: CartLine[];
  /** False until the saved cart has been restored. */
  cartRestored: boolean;
  pricing: ReturnType<typeof cartMath>;
  cartQuote: ReturnType<typeof useCartQuote>;
  cartOpen: boolean;
  menuOpen: boolean;
  menuCat: string | null;
  searchOpen: boolean;
  query: string;
  sheet: Sheet;
  quickId: string;
  qColor: number;
  qSize: string | null;
  toast: string;
  toastOn: boolean;
  account: ReturnType<typeof useCustomerAuth>;
  extraLock: boolean;
  anyOverlay: boolean;
  openCart: () => void;
  openMenu: () => void;
  openSearch: () => void;
  openQuick: (id: string, selection?: { color?: string; size?: string }) => void;
  closeAll: () => void;
  setMenuCat: (id: string | null) => void;
  setQuery: (q: string) => void;
  setQColor: (i: number) => void;
  setQSize: (size: string) => void;
  addMany: (list: AddItem[], openCart?: boolean) => void;
  setQtyLine: (key: string, delta: number) => void;
  setLineSelection: (key: string, selection: { color: string; size: string }) => void;
  setUnitSelection: (key: string, selection: { color: string; size: string }) => void;
  /** Cart discounts and gifts by cart total, as configured in the admin. */
  cartRewards: PublicCartRewards;
  /** Adds or replaces the unit claimed for a gift; null removes it. */
  setGift: (giftId: string, selection: { color: string; size: string } | null) => void;
  flash: (msg: string) => void;
  setExtraLock: (on: boolean) => void;
};

const Ctx = createContext<Store | null>(null);

const noCartRewards: PublicCartRewards = { unit: "fixed", discounts: [], gifts: [] };

export function StoreProvider({ children, customerAuth, cartRewards = noCartRewards }: {
  children: React.ReactNode; customerAuth: CustomerAuthConfig; cartRewards?: PublicCartRewards;
}) {
  const catalog = useCatalog();
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const [cart, setCart] = useState<CartLine[]>([]);
  const cartQuote = useCartQuote(cart, true);
  const pricedCart = useMemo(() => cart.map(line => {
    if (line.gift) return line.unitPrice === 0 ? line : { ...line, unitPrice: 0 };
    const product = catalog.product(line.pid);
    if (!product) return line;
    const variant = line.variantId
      ? product.choices?.find(choice => choice.id === line.variantId)
      : product.choices?.find(choice => choice.color === line.color && choice.size === line.size);
    const price = variant?.price ?? line.unitPrice ?? product.price;
    const unit = checkoutUnit(price, product.price, product.checkoutPrice, variant?.checkoutPrice);
    return unit === line.unitPrice ? line : { ...line, unitPrice: unit };
  }), [cart, catalog]);
  const pricing = useMemo(() => ({ ...cartMath(pricedCart), ...cartQuote.quote }), [pricedCart, cartQuote.quote]);
  const [cartOpen, setCartOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuCat, setMenuCat] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [sheet, setSheet] = useState<Sheet>(null);
  const [quickId, setQuickId] = useState("p1");
  const [qColor, setQColor] = useState(0);
  const [qSize, setQSize] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const [toastOn, setToastOn] = useState(false);
  const account = useCustomerAuth(customerAuth);
  const [extraLockCount, setExtraLockCount] = useState(0);
  const extraLock = extraLockCount > 0;
  const setExtraLock = useCallback((on: boolean) => {
    setExtraLockCount((count) => Math.max(0, count + (on ? 1 : -1)));
  }, []);
  const [ready, setReady] = useState(false);
  useCartAnalytics(ready, cart, cartQuote.quote?.analytics);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const preloadCatalog = useCatalogPreload();

  useEffect(() => {
    // A saved cart can only be checked against the complete catalog.
    try {
      if (localStorage.getItem("ahim-cart")?.startsWith("[{")) preloadCatalog();
    } catch {
      /* storage unavailable */
    }
  }, [preloadCatalog]);

  useEffect(() => {
    if (ready || !catalog.ready) return;
    try {
      const raw = localStorage.getItem("ahim-cart");
      if (raw) {
        const parsed = JSON.parse(raw) as CartLine[];
        if (Array.isArray(parsed)) {
          const saved = parsed.filter((l) => l && catalogRef.current.product(l.pid) && l.qty > 0)
            .map((line) => ({ ...line, instanceId: line.instanceId || crypto.randomUUID() }));
          setCart((added) => mergeCartLines(saved, added));
        }
      }
    } catch {
      /* ignore broken storage */
    }
    setReady(true);
  }, [ready, catalog.ready]);

  useEffect(() => {
    if (ready) localStorage.setItem("ahim-cart", JSON.stringify(cart));
  }, [cart, ready]);

  useCheckoutReturn(ready, setCart);

  const anyOverlay = cartOpen || menuOpen || searchOpen || !!sheet || extraLock;

  useLayoutEffect(() => {
    if (!anyOverlay) return;
    return lockPageScroll();
  }, [anyOverlay]);

  const flash = useCallback((msg: string) => {
    if (timer.current) clearTimeout(timer.current);
    setToast(msg);
    setToastOn(true);
    timer.current = setTimeout(() => setToastOn(false), 2200);
  }, []);

  const closeAll = useCallback(() => {
    setCartOpen(false);
    setMenuOpen(false);
    setSearchOpen(false);
    setSheet(null);
    setMenuCat(null);
  }, []);

  const openCart = useCallback(() => {
    setCartOpen(true);
    setMenuOpen(false);
    setSearchOpen(false);
    setSheet(null);
  }, []);

  const openMenu = useCallback(() => {
    setMenuOpen(true);
    setMenuCat(null);
    setCartOpen(false);
    setSearchOpen(false);
    setSheet(null);
  }, []);

  const openSearch = useCallback(() => {
    setSearchOpen(true);
    setCartOpen(false);
    setMenuOpen(false);
    setSheet(null);
  }, []);

  const openQuick = useCallback((id: string, selection?: { color?: string; size?: string }) => {
    const p = catalog.product(id);
    if (!p) return;
    setQuickId(id);
    const color = productColorIndex(p, selection?.color, selection?.size);
    setQColor(color);
    const sizes = productSizeOptions(p, p.colors[color] || "");
    const requestedSize = selection?.size ? sizeLabel(selection.size) : null;
    setQSize(selection?.size
      ? sizes.find((option) => option.available && option.label === requestedSize)?.label ?? null
      : sizes.length === 1 && sizes[0].available ? sizes[0].label : null);
    setSheet("quick");
    setCartOpen(false);
    setMenuOpen(false);
    setSearchOpen(false);
  }, [catalog]);

  const addMany = useCallback(
    (list: AddItem[], open = false) => {
      setCart((prev) => {
        const next = prev.slice();
        list.forEach(([pid, ci, size, qty, packUnits]) => {
          const p = catalog.product(pid);
          if (!p || qty <= 0) return;
          const color = p.colors[ci] || "";
          const variant = packUnits ? p.choices?.find((choice) => choice.available && (choice.sourceVariantId
            ? choice.sourceVariantId === packUnits[0]?.variantId : choice.color === color && choice.size === size))
            : pickVariant(p, color, size);
          if (packUnits && !variant) return;
          const key = packUnits ? JSON.stringify([pid, variant?.id, packUnits]) : `${pid}|${color}|${size}`;
          const i = next.findIndex((l) => l.key === key);
          if (i >= 0) next[i] = { ...next[i], qty: next[i].qty + qty };
          else next.push({ key, pid, color, size, qty, instanceId: crypto.randomUUID(), variantId: variant?.id, unitPrice: checkoutUnit(variant?.price ?? p.price, p.price, p.checkoutPrice, variant?.checkoutPrice), ...(packUnits && { packUnits }) });
        });
        return next;
      });
      setSheet(null);
      setMenuOpen(false);
      setSearchOpen(false);
      setCartOpen(open);
      flash(list.length > 1 ? `${list.length} פריטים נוספו לסל` : "נוסף לסל");
    },
    [catalog, flash]
  );

  const setQtyLine = useCallback((key: string, delta: number) => {
    setCart((prev) => prev.map((l) => (l.key === key ? { ...l, qty: l.qty + delta } : l)).filter((l) => l.qty > 0));
  }, []);

  const setLineSelection = useCallback((key: string, selection: { color: string; size: string }) => {
    setCart((prev) => {
      const line = prev.find((item) => item.key === key);
      const product = line && catalog.product(line.pid);
      return product ? updateCartSelection(prev, key, product, selection) : prev;
    });
  }, [catalog]);

  const setUnitSelection = useCallback((key: string, selection: { color: string; size: string }) => {
    const instanceId = crypto.randomUUID();
    setCart((prev) => {
      const line = prev.find((item) => item.key === key);
      const product = line && catalog.product(line.pid);
      return product ? updateCartUnitSelection(prev, key, product, selection, instanceId) : prev;
    });
  }, [catalog]);

  const setGift = useCallback((giftId: string, selection: { color: string; size: string } | null) => {
    const gift = cartRewards.gifts.find(item => item.id === giftId && item.kind === "product");
    const product = gift?.productId ? catalog.product(gift.productId) : undefined;
    const instanceId = crypto.randomUUID();
    setCart((prev) => {
      const rest = prev.filter(line => line.gift !== giftId);
      if (!selection) return rest;
      if (!product) return prev;
      const size = productSizeOptions(product, selection.color).find(option => option.available && option.label === sizeLabel(selection.size));
      const variant = size && product.choices?.find(choice => choice.available && choice.color === selection.color && choice.size === size.value);
      if (!size || !variant) return prev;
      return [...rest, {
        key: giftLineKey(giftId), pid: product.id, color: selection.color, size: size.value, qty: 1,
        instanceId, variantId: variant.id, unitPrice: 0, gift: giftId,
      }];
    });
  }, [cartRewards, catalog]);

  const quote = cartQuote.quote;
  useEffect(() => {
    // The quote describes the current cart, so it decides which gifts the cart still earns.
    if (!quote) return;
    const eligible = eligibleGiftIds(cartRewards, quote.giftBasis);
    const rejected = new Set(quote.rejectedGifts);
    const keep = (line: CartLine) => !line.gift || (eligible.has(line.gift) && !rejected.has(line.gift));
    setCart((prev) => prev.every(keep) ? prev : prev.filter(keep));
    if (rejected.size) flash("לא הצלחנו לאשר את המתנה בקופה. נסו לבחור אותה שוב בעוד רגע.");
  }, [quote, cartRewards, flash]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("dialog:modal")) closeAll();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeAll]);

  const value = useMemo<Store>(
    () => ({
      cart,
      cartRestored: ready,
      pricing,
      cartQuote,
      cartOpen,
      menuOpen,
      menuCat,
      searchOpen,
      query,
      sheet,
      quickId,
      qColor,
      qSize,
      toast,
      toastOn,
      account,
      extraLock,
      anyOverlay,
      openCart,
      openMenu,
      openSearch,
      openQuick,
      closeAll,
      setMenuCat,
      setQuery,
      setQColor,
      setQSize,
      addMany,
      setQtyLine,
      setLineSelection,
      setUnitSelection,
      cartRewards,
      setGift,
      flash,
      setExtraLock,
    }),
    [
      cart,
      ready,
      pricing,
      cartQuote,
      cartOpen,
      menuOpen,
      menuCat,
      searchOpen,
      query,
      sheet,
      quickId,
      qColor,
      qSize,
      toast,
      toastOn,
      account,
      extraLock,
      anyOverlay,
      openCart,
      openMenu,
      openSearch,
      openQuick,
      closeAll,
      addMany,
      setQtyLine,
      setLineSelection,
      setUnitSelection,
      cartRewards,
      setGift,
      flash,
    ]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useStore");
  return ctx;
}

export function useScrollLock(on: boolean) {
  const { setExtraLock } = useStore();
  useLayoutEffect(() => {
    if (!on) return;
    // Acquire before focus or dialog effects can move the viewport. Each
    // overlay owns its lock, so closing one cannot unlock another.
    const release = lockPageScroll();
    setExtraLock(true);
    return () => {
      release();
      setExtraLock(false);
    };
  }, [on, setExtraLock]);
}
