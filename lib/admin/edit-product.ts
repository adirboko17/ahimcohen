import "server-only";
import { adminGraphQL } from "@/lib/shopify/admin-bundles";
import { saleExclusionCollections } from "./promotions";
import { waitForSaleExclusion, withProductPriceEdit } from "./sale-price-guard";

export class InvalidProductEdit extends Error {}

type Variant = { id: string; title: string; sku: string | null; price: string; compareAtPrice: string | null };
type EditableProduct = { id: string; title: string; description: string; variants: Variant[] };
type Page = { nodes: Variant[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
type Result = { userErrors: { message: string }[] };
type VariantUpdate = {
  id: string;
  price?: string;
  compareAtPrice?: string | null;
  inventoryItem?: { sku: string };
  metafields?: { namespace: string; key: string; type: string; value: string }[];
};

function checkResult(result: Result) {
  if (result.userErrors.length) throw new InvalidProductEdit(result.userErrors.map(error => error.message).join(" · "));
}

export async function readEditableProduct(handle: string): Promise<EditableProduct> {
  if (!/^[\p{L}\p{N}\p{M}_-]{1,255}$/u.test(handle) || /^ahim-bundle-[a-f0-9]{24}$/.test(handle)) {
    throw new InvalidProductEdit("בחרו מוצר מהקטלוג.");
  }
  const fields = "nodes { id title sku price compareAtPrice } pageInfo { hasNextPage endCursor }";
  const { productByIdentifier: product } = await adminGraphQL<{
    productByIdentifier: (Omit<EditableProduct, "variants"> & { status: string; variants: Page }) | null;
  }>(`query EditableProduct($identifier: ProductIdentifierInput!) {
    productByIdentifier(identifier: $identifier) { id title description status variants(first: 250) { ${fields} } }
  }`, { identifier: { handle } });
  if (!product || !["ACTIVE", "UNLISTED"].includes(product.status)) {
    throw new InvalidProductEdit("המוצר אינו זמין עוד לעריכה.");
  }
  const variants = [...product.variants.nodes];
  let page = product.variants.pageInfo;
  while (page.hasNextPage) {
    if (!page.endCursor) throw new Error("Shopify לא החזירה את כל הווריאציות.");
    const next = await adminGraphQL<{ product: { variants: Page } | null }>(`query EditableVariants($id: ID!, $after: String!) {
      product(id: $id) { variants(first: 250, after: $after) { ${fields} } }
    }`, { id: product.id, after: page.endCursor });
    if (!next.product || next.product.variants.pageInfo.endCursor === page.endCursor) {
      throw new Error("Shopify לא החזירה את כל הווריאציות.");
    }
    variants.push(...next.product.variants.nodes);
    page = next.product.variants.pageInfo;
  }
  return { id: product.id, title: product.title, description: product.description, variants };
}

function textField(form: FormData, name: string, max: number) {
  const value = form.get(name);
  if (typeof value !== "string" || value.length > max) throw new InvalidProductEdit("בדקו את הפרטים שהוזנו.");
  return value.replace(/\r\n/g, "\n").trim();
}

function priceField(value: string) {
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(value)) {
    throw new InvalidProductEdit("הזינו מחיר תקין עם עד שתי ספרות אחרי הנקודה.");
  }
  return Number(value).toFixed(2);
}

function descriptionHtml(text: string) {
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return escaped ? escaped.split(/\n{2,}/).map(paragraph => `<p>${paragraph.replace(/\n/g, "<br>")}</p>`).join("") : "";
}

function checkedChange<T>(before: T, current: T, desired: T) {
  if (desired === before || desired === current) return false;
  if (current !== before) throw new InvalidProductEdit("פרטי המוצר עודכנו במקום אחר. בחרו את המוצר מחדש לפני השמירה.");
  return true;
}

function isOnSale(variant: Variant) {
  return variant.compareAtPrice != null && Number(variant.compareAtPrice) > Number(variant.price);
}

function prices(variant: Variant) {
  const onSale = isOnSale(variant);
  return JSON.stringify([Number(onSale ? variant.compareAtPrice : variant.price), onSale ? Number(variant.price) : null]);
}

export async function saveProductEdit(form: FormData) {
  const handle = textField(form, "handle", 255);
  const product = await readEditableProduct(handle);
  if (form.get("productId") !== product.id) throw new InvalidProductEdit("המוצר השתנה. בחרו אותו מחדש.");

  if (form.get("operation") === "details") {
    const title = textField(form, "title", 255);
    const description = textField(form, "description", 100000);
    if (!title) throw new InvalidProductEdit("הזינו שם מוצר.");
    const changeTitle = checkedChange(textField(form, "originalTitle", 255), product.title.trim(), title);
    const changeDescription = checkedChange(textField(form, "originalDescription", 100000), product.description.replace(/\r\n/g, "\n").trim(), description);
    if (changeDescription && description.length > 20000) throw new InvalidProductEdit("התיאור יכול להכיל עד 20,000 תווים.");
    const update = {
      id: product.id,
      ...(changeTitle && { title }),
      ...(changeDescription && { descriptionHtml: descriptionHtml(description) }),
    };
    if (Object.keys(update).length === 1) return false;
    const metafields = [
      ...(changeTitle ? ["manual_title"] : []),
      ...(changeDescription ? ["manual_description"] : []),
    ].map(key => ({ namespace: "ahim_admin", key, type: "boolean", value: "true" }));
    const { productUpdate } = await adminGraphQL<{ productUpdate: Result & { product: { id: string } | null } }>(
      `mutation SaveProductDetails($product: ProductUpdateInput!) {
        productUpdate(product: $product) { product { id } userErrors { message } }
      }`, { product: { ...update, metafields } });
    checkResult(productUpdate);
    if (!productUpdate.product) throw new Error("Shopify לא אישרה את עדכון המוצר.");
    return true;
  }

  if (form.get("operation") !== "variant") throw new InvalidProductEdit("פעולת העריכה אינה תקינה.");
  return withProductPriceEdit(product.id, async () => {
    const latest = await readEditableProduct(handle);
    if (latest.id !== product.id) throw new InvalidProductEdit("המוצר השתנה. בחרו אותו מחדש.");
    return saveVariantEdit(handle, latest, form);
  });
}

async function saveVariantEdit(handle: string, product: EditableProduct, form: FormData) {
  const variant = product.variants.find(row => row.id === form.get("variantId"));
  if (!variant) throw new InvalidProductEdit("הווריאציה השתנתה. בחרו אותה מחדש.");
  const regular = priceField(textField(form, "regular", 11));
  const saleInput = textField(form, "sale", 11);
  const sale = saleInput ? priceField(saleInput) : null;
  if (sale && Number(sale) >= Number(regular)) throw new InvalidProductEdit("מחיר המבצע צריך להיות נמוך מהמחיר הרגיל.");
  const sku = textField(form, "sku", 255);
  const allPrices = form.get("allPrices") === "on";
  const desiredPrices = JSON.stringify([Number(regular), sale === null ? null : Number(sale)]);
  const changePrices = checkedChange(textField(form, "originalPrices", 40), prices(variant), desiredPrices);
  const changeSku = checkedChange(textField(form, "originalSku", 255), variant.sku?.trim() ?? "", sku);
  if (allPrices && !changePrices && desiredPrices !== prices(variant)) {
    throw new InvalidProductEdit("מחיר הווריאציה התעדכן. בחרו את המוצר מחדש לפני החלת המחירים.");
  }
  const updatedVariants: VariantUpdate[] = (allPrices ? product.variants : [variant]).flatMap(row => {
    const price = sale ?? regular;
    const compareAtPrice = sale ? regular : null;
    const priceChanged = (allPrices || changePrices) && prices(row) !== desiredPrices;
    const skuChanged = row.id === variant.id && changeSku;
    if (!priceChanged && !skuChanged) return [];
    return [{
      id: row.id,
      ...(priceChanged && { price, compareAtPrice }),
      ...(skuChanged && { inventoryItem: { sku } }),
      metafields: [
        ...(priceChanged ? ["manual_price"] : []),
        ...(skuChanged ? ["manual_sku"] : []),
      ].map(key => ({ namespace: "ahim_admin", key, type: "boolean", value: "true" })),
    }];
  });
  return commitVariantPrices(handle, product, updatedVariants, allPrices);
}

async function commitVariantPrices(handle: string, product: EditableProduct, updatedVariants: VariantUpdate[], allPrices: boolean) {
  if (!updatedVariants.length) return false;
  if (updatedVariants.length > 250) throw new InvalidProductEdit("אפשר לעדכן עד 250 וריאציות בפעולה אחת. בחרו וריאציה בודדת.");
  const saleUpdates = new Set(updatedVariants.filter(update => update.compareAtPrice != null).map(update => update.id));
  const collections = saleUpdates.size ? await saleExclusionCollections() : [];
  if (!collections.length) {
    await updateProductVariants(product.id, updatedVariants);
    return true;
  }

  const saleVariants = product.variants.filter(row => saleUpdates.has(row.id));
  // Setting the compare-at price equal to the current price removes eligibility without showing a sale.
  const staged = saleVariants.filter(row => row.compareAtPrice === null);
  const stagedIds = new Set(staged.map(row => row.id));
  try {
    if (staged.length) {
      await updateProductVariants(product.id, staged.map(row => ({ id: row.id, compareAtPrice: row.price })));
    }
    await waitForSaleExclusion(product.id, collections, [...saleUpdates], saleVariants.some(row => !isOnSale(row)));
    const latest = await readEditableProduct(handle);
    const now = new Map(latest.variants.map(row => [row.id, row]));
    const before = new Map(product.variants.map(row => [row.id, row]));
    const changed = updatedVariants.some(update => {
      const current = now.get(update.id);
      const original = before.get(update.id);
      if (!current || !original) return true;
      return (update.price !== undefined && (current.price !== original.price ||
        current.compareAtPrice !== (stagedIds.has(update.id) ? original.price : original.compareAtPrice))) ||
        (update.inventoryItem !== undefined && current.sku !== original.sku);
    });
    if (latest.id !== product.id || changed || (allPrices && (before.size !== now.size || [...before.keys()].some(id => !now.has(id))))) {
      throw new InvalidProductEdit("פרטי המוצר עודכנו בזמן ההמתנה. בחרו את המוצר מחדש לפני השמירה.");
    }
    await updateProductVariants(product.id, updatedVariants);
    return true;
  } catch (error) {
    if (staged.length) {
      try {
        const latest = await readEditableProduct(handle);
        if (latest.id === product.id) {
          const current = new Map(latest.variants.map(row => [row.id, row]));
          const rollback = staged.flatMap(row => {
            const value = current.get(row.id);
            return value?.price === row.price && value.compareAtPrice === row.price ? [{ id: row.id, compareAtPrice: null }] : [];
          });
          if (rollback.length) await updateProductVariants(product.id, rollback);
        }
      } catch (rollbackError) {
        console.error("Could not clear staged product compare-at prices", rollbackError);
      }
    }
    throw error;
  }
}

export async function writeCompareAtSale(handle: string, desired: { id: string; price: string; compareAtPrice: string | null }[]) {
  const product = await readEditableProduct(handle);
  const wanted = new Map(desired.map(row => [row.id, row]));
  return withProductPriceEdit(product.id, async () => {
    const latest = await readEditableProduct(handle);
    if (latest.id !== product.id) throw new InvalidProductEdit("המוצר השתנה. נסו שוב.");
    const updatedVariants = latest.variants.flatMap(row => {
      const next = wanted.get(row.id);
      if (!next || (row.price === next.price && (row.compareAtPrice ?? null) === next.compareAtPrice)) return [];
      return [{
        id: row.id, price: next.price, compareAtPrice: next.compareAtPrice,
        metafields: [{ namespace: "ahim_admin", key: "manual_price", type: "boolean", value: "true" }],
      }];
    });
    return commitVariantPrices(handle, latest, updatedVariants, false);
  });
}

async function updateProductVariants(id: string, variants: VariantUpdate[]) {
  const { productVariantsBulkUpdate } = await adminGraphQL<{
    productVariantsBulkUpdate: Result & { productVariants: { id: string }[] | null };
  }>(`mutation SaveProductVariants($id: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $id, variants: $variants, allowPartialUpdates: false) {
      productVariants { id } userErrors { message }
    }
  }`, { id, variants });
  checkResult(productVariantsBulkUpdate);
  if (productVariantsBulkUpdate.productVariants?.length !== variants.length) {
    throw new Error("Shopify לא אישרה את עדכון כל הווריאציות.");
  }
}
