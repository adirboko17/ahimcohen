import "server-only";
import { randomUUID } from "node:crypto";
import { revalidateTag } from "next/cache";
import type { Product } from "@/lib/catalog";
import { loadShopCatalog } from "@/lib/shopify/load-catalog";
import { InvalidProductEdit, readEditableProduct, writeCompareAtSale } from "./edit-product";
import type { SaleCampaign, SaleCampaignVariant } from "./models";
import { plannedSalePrice, productInCategory } from "./price-offers";
import type { PromotionTarget } from "./promotion-eligibility";
import { promotionTarget } from "./promotions";
import { changeAdminStore, readAdminStore } from "./storage";

export class InvalidSaleCampaign extends Error {}

const requestId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function text(form: FormData, key: string, limit: number) {
  const value = form.get(key);
  if (typeof value !== "string" || value.length > limit) throw new InvalidSaleCampaign("בדקו את הפרטים שהוזנו.");
  return value.trim();
}

function readSaleForm(form: FormData) {
  const title = text(form, "title", 100);
  if (!title) throw new InvalidSaleCampaign("הזינו שם למבצע.");
  if (form.get("method") !== "sale") throw new InvalidSaleCampaign("בחרו את סוג המבצע.");
  const unit = form.get("unit") === "fixed" ? "fixed" as const : form.get("unit") === "percent" ? "percent" as const : "";
  const input = text(form, "amount", 11);
  const amount = Number(input);
  if (!unit || !/^\d{1,8}(?:\.\d{1,2})?$/.test(input) || amount <= 0 || (unit === "percent" && amount > 100)) {
    throw new InvalidSaleCampaign("הזינו סכום חיובי או אחוז הנחה בין 0.01 ל־100.");
  }
  const labelValue = form.get("offerLabel");
  const label = typeof labelValue === "string" ? labelValue.trim() : "";
  if (label.length > 60) throw new InvalidSaleCampaign("טקסט התווית יכול להכיל עד 60 תווים.");
  if (form.get("showLabel") === "on" && !label) throw new InvalidSaleCampaign("הזינו את טקסט התווית שתופיע על המוצרים.");
  return { title, unit, amount, label: form.get("showLabel") === "on" ? label : "", showOnOffers: form.get("showOnOffers") === "on" };
}

function selectedProducts(products: Product[], target: PromotionTarget, productId: string) {
  return products.filter(product => {
    if (!product.shopifyProductId || product.bundleSourceId) return false;
    if (target.scope === "product") return product.id === productId;
    if (target.scope === "category") return productInCategory(product, target.path);
    return true;
  });
}

async function planPrices(products: Product[], unit: "percent" | "fixed", amount: number, previous: Map<string, SaleCampaignVariant>) {
  const variants: SaleCampaignVariant[] = [];
  const writes = new Map<string, { id: string; price: string; compareAtPrice: string }[]>();
  for (const product of products) {
    let current;
    try {
      current = await readEditableProduct(product.id);
    } catch (error) {
      if (error instanceof InvalidProductEdit) continue;
      throw error;
    }
    const updates: { id: string; price: string; compareAtPrice: string }[] = [];
    for (const variant of current.variants) {
      const saved = previous.get(variant.id);
      const next = plannedSalePrice(saved?.price ?? variant.price, saved ? saved.compareAt : variant.compareAtPrice, unit, amount);
      if (!next) continue;
      variants.push({
        productId: product.id, variantId: variant.id, price: saved?.price ?? variant.price,
        compareAt: saved ? saved.compareAt : variant.compareAtPrice, writtenPrice: next.price, writtenCompare: next.compareAtPrice,
        ...(saved?.writtenPrice && { previousWritten: saved.writtenPrice }),
      });
      if (variant.price !== next.price || (variant.compareAtPrice ?? null) !== next.compareAtPrice) updates.push({ id: variant.id, ...next });
    }
    if (updates.length) writes.set(product.id, updates);
  }
  return { variants, writes };
}

async function writePrices(writes: Map<string, { id: string; price: string; compareAtPrice: string }[]>) {
  for (const [productId, updates] of writes) await writeCompareAtSale(productId, updates);
  if (writes.size) revalidateTag("shop-catalog");
}

async function restoreVariants(variants: SaleCampaignVariant[]) {
  const byProduct = new Map<string, SaleCampaignVariant[]>();
  for (const variant of variants) {
    const rows = byProduct.get(variant.productId) ?? [];
    rows.push(variant);
    byProduct.set(variant.productId, rows);
  }
  let restored = false;
  for (const [productId, rows] of byProduct) {
    const current = await readEditableProduct(productId).catch(error => {
      if (error instanceof InvalidProductEdit) return null;
      throw error;
    });
    if (!current) continue;
    const now = new Map(current.variants.map(variant => [variant.id, variant]));
    const desired = rows.flatMap(row => {
      const live = now.get(row.variantId);
      if (!live || (live.price !== row.writtenPrice && live.price !== row.previousWritten)) return [];
      return [{ id: row.variantId, price: row.price, compareAtPrice: row.compareAt }];
    });
    if (!desired.length) continue;
    await writeCompareAtSale(productId, desired);
    restored = true;
  }
  if (restored) revalidateTag("shop-catalog");
}

function remember(campaign: SaleCampaign) {
  return changeAdminStore(store => {
    const campaigns = store.saleCampaigns ?? [];
    const claimed = new Set(campaigns.flatMap(item => item.id === campaign.id ? [] : item.variants.map(variant => variant.variantId)));
    if (campaign.variants.some(variant => claimed.has(variant.variantId))) {
      throw new InvalidSaleCampaign("חלק מהמוצרים כבר נמצאים במחירי מבצע אחרים. ערכו או מחקו את המבצע הקיים לפני שמחילים מחיר נוסף.");
    }
    const index = campaigns.findIndex(item => item.id === campaign.id);
    if (index < 0) campaigns.unshift(campaign);
    else campaigns[index] = campaign;
    store.saleCampaigns = campaigns;
  });
}

export async function createSaleCampaign(form: FormData) {
  const submission = text(form, "requestId", 36);
  if (!requestId.test(submission)) throw new InvalidSaleCampaign("רעננו את הטופס ונסו שוב.");
  const existing = (await readAdminStore()).saleCampaigns?.find(item => item.requestId === submission);
  if (existing) {
    await writePrices(await pendingWrites(existing));
    return;
  }
  const offer = readSaleForm(form);
  const target = await promotionTarget(form);
  const productId = target.scope === "product" ? text(form, "productId", 255) : "";
  const { products } = await loadShopCatalog();
  const selected = selectedProducts(products, target, productId);
  if (!selected.length) throw new InvalidSaleCampaign("לא נמצאו מוצרים שההנחה חלה עליהם.");
  const planned = await planPrices(selected, offer.unit, offer.amount, new Map());
  if (!planned.variants.length) throw new InvalidSaleCampaign("ההנחה לא מורידה את המחיר של אף מוצר.");
  const campaign: SaleCampaign = {
    id: `sale:${randomUUID()}`, requestId: submission, title: offer.title, unit: offer.unit, amount: offer.amount,
    scope: target.scope, productId, category: target.scope === "category" ? target.path : "", label: offer.label,
    showOnOffers: offer.showOnOffers, variants: planned.variants,
  };
  await remember(campaign);
  await writePrices(planned.writes);
}

async function pendingWrites(campaign: SaleCampaign) {
  const writes = new Map<string, { id: string; price: string; compareAtPrice: string }[]>();
  const byProduct = new Map<string, SaleCampaignVariant[]>();
  for (const variant of campaign.variants) {
    const rows = byProduct.get(variant.productId) ?? [];
    rows.push(variant);
    byProduct.set(variant.productId, rows);
  }
  for (const [productId, rows] of byProduct) {
    const current = await readEditableProduct(productId);
    const now = new Map(current.variants.map(variant => [variant.id, variant]));
    const updates = rows.flatMap(row => {
      const live = now.get(row.variantId);
      if (!live || (live.price === row.writtenPrice && (live.compareAtPrice ?? null) === row.writtenCompare)) return [];
      return [{ id: row.variantId, price: row.writtenPrice, compareAtPrice: row.writtenCompare }];
    });
    if (updates.length) writes.set(productId, updates);
  }
  return writes;
}

export async function updateSaleCampaign(form: FormData) {
  const id = text(form, "id", 80);
  const current = (await readAdminStore()).saleCampaigns?.find(item => item.id === id);
  if (!current) throw new InvalidSaleCampaign("מחיר המבצע לא נמצא.");
  if (current.productEditor) throw new InvalidSaleCampaign("יש לשנות את ההנחה במסך עריכת מוצרים.");
  const offer = readSaleForm(form);
  const target = await promotionTarget(form);
  const productId = target.scope === "product" ? text(form, "productId", 255) : "";
  const { products } = await loadShopCatalog();
  const selected = selectedProducts(products, target, productId);
  if (!selected.length) throw new InvalidSaleCampaign("לא נמצאו מוצרים שההנחה חלה עליהם.");
  const previous = new Map(current.variants.map(variant => [variant.variantId, variant]));
  const planned = await planPrices(selected, offer.unit, offer.amount, previous);
  if (!planned.variants.length) throw new InvalidSaleCampaign("ההנחה לא מורידה את המחיר של אף מוצר.");
  const kept = new Set(planned.variants.map(variant => variant.variantId));
  await restoreVariants(current.variants.filter(variant => !kept.has(variant.variantId)));
  const campaign = {
    ...current, title: offer.title, unit: offer.unit, amount: offer.amount, scope: target.scope, productId,
    category: target.scope === "category" ? target.path : "", label: offer.label,
    showOnOffers: offer.showOnOffers, variants: planned.variants,
  };
  await remember(campaign);
  await writePrices(planned.writes);
}

export async function deleteSaleCampaign(id: string) {
  const campaign = (await readAdminStore()).saleCampaigns?.find(item => item.id === id);
  if (!campaign) throw new InvalidSaleCampaign("מחיר המבצע לא נמצא.");
  if (campaign.productEditor) throw new InvalidSaleCampaign("יש להסיר את ההנחה במסך עריכת מוצרים.");
  await restoreVariants(campaign.variants);
  await changeAdminStore(store => {
    store.saleCampaigns = (store.saleCampaigns ?? []).filter(item => item.id !== id);
  });
}

export async function readSaleCampaign(id: string) {
  const campaign = (await readAdminStore()).saleCampaigns?.find(item => item.id === id);
  if (!campaign) throw new InvalidSaleCampaign("מחיר המבצע לא נמצא.");
  return {
    id: campaign.id, title: campaign.title, method: "sale" as const, code: "", unit: campaign.unit,
    amount: String(campaign.amount), scope: campaign.scope, productId: campaign.productId, category: campaign.category,
    excludeBundles: false, excludeSale: false, ended: false, showPrice: false,
    showOnOffers: campaign.showOnOffers !== false, label: campaign.label,
  };
}
