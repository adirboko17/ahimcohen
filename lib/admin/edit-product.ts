import "server-only";
import { randomUUID } from "node:crypto";
import { adminGraphQL } from "@/lib/shopify/admin-bundles";
import { InvalidVariations, normalizeColor, normalizeSize, variationLimits } from "./product-variations";
import { saleExclusionCollections } from "./promotions";
import { waitForSaleExclusion, withProductPriceEdit } from "./sale-price-guard";

export class InvalidProductEdit extends Error {}

type Variant = {
  id: string; title: string; sku: string | null; price: string; compareAtPrice: string | null;
  selectedOptions: { name: string; value: string }[];
  inventoryPolicy: "CONTINUE" | "DENY"; inventoryItemId: string; tracked: boolean; available: number; inStock: boolean;
};
type ProductOption = { id: string; name: string; values: { id: string; name: string }[] };
type EditableProduct = { id: string; title: string; description: string; options: ProductOption[]; variants: Variant[] };
type RawVariant = {
  id: string; title: string; sku: string | null; price: string; compareAtPrice: string | null;
  selectedOptions: { name: string; value: string }[]; inventoryPolicy: "CONTINUE" | "DENY"; sellableOnlineQuantity: number;
  inventoryItem: { id: string; tracked: boolean };
};
type Page = { nodes: RawVariant[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
type Result = { userErrors: { message: string }[] };
type VariantUpdate = {
  id: string;
  price?: string;
  compareAtPrice?: string | null;
  inventoryPolicy?: "CONTINUE" | "DENY";
  inventoryItem?: { sku?: string; tracked?: boolean; requiresShipping?: boolean };
  optionValues?: { optionName: string; name: string }[];
  metafields?: { namespace: string; key: string; type: string; value: string }[];
};
const manualStock = { namespace: "ahim_admin", key: "manual_stock", type: "boolean", value: "true" };

function checkResult(result: Result) {
  if (result.userErrors.length) throw new InvalidProductEdit(result.userErrors.map(error => error.message).join(" · "));
}

export async function readEditableProduct(handle: string): Promise<EditableProduct> {
  if (!/^[\p{L}\p{N}\p{M}_-]{1,255}$/u.test(handle) || /^ahim-bundle-[a-f0-9]{24}$/.test(handle)) {
    throw new InvalidProductEdit("בחרו מוצר מהקטלוג.");
  }
  const fields = `nodes { id title sku price compareAtPrice selectedOptions { name value } inventoryPolicy sellableOnlineQuantity inventoryItem { id tracked } } pageInfo { hasNextPage endCursor }`;
  const { productByIdentifier: product } = await adminGraphQL<{
    productByIdentifier: (Omit<EditableProduct, "options" | "variants"> & {
      status: string; options: { id: string; name: string; optionValues: { id: string; name: string }[] }[]; variants: Page;
    }) | null;
  }>(`query EditableProduct($identifier: ProductIdentifierInput!) {
    productByIdentifier(identifier: $identifier) {
      id title description status options { id name optionValues { id name } } variants(first: 250) { ${fields} }
    }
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
  return {
    id: product.id, title: product.title, description: product.description,
    options: product.options.map(option => ({ id: option.id, name: option.name, values: option.optionValues })),
    variants: variants.map(presentVariant),
  };
}

function presentVariant(variant: RawVariant): Variant {
  const inStock = !variant.inventoryItem.tracked || variant.inventoryPolicy === "CONTINUE" || variant.sellableOnlineQuantity > 0;
  return {
    id: variant.id, title: variant.title, sku: variant.sku, price: variant.price, compareAtPrice: variant.compareAtPrice,
    selectedOptions: variant.selectedOptions, inventoryPolicy: variant.inventoryPolicy, inventoryItemId: variant.inventoryItem.id,
    tracked: variant.inventoryItem.tracked, available: variant.sellableOnlineQuantity, inStock,
  };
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
  if (form.get("operation") === "delete") return deleteProduct(product);
  if (form.get("operation") === "variations") return saveVariations(handle, product, form);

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

type SaleChecks = {
  expected: EditableProduct;
  collections: string[];
  beforePublish?: () => Promise<void>;
};

async function commitVariantPrices(handle: string, product: EditableProduct, updatedVariants: VariantUpdate[], allPrices: boolean, checks?: SaleChecks) {
  if (!updatedVariants.length && !checks) return false;
  if (updatedVariants.length > 250) throw new InvalidProductEdit("אפשר לעדכן עד 250 וריאציות בפעולה אחת. בחרו וריאציה בודדת.");
  const saleUpdates = new Set(updatedVariants.filter(update => update.compareAtPrice != null).map(update => update.id));
  const collections = [...new Set([...(saleUpdates.size ? await saleExclusionCollections() : []), ...(checks?.collections ?? [])])];
  if (!collections.length) {
    await checks?.beforePublish?.();
    if (updatedVariants.length) await updateProductVariants(product.id, updatedVariants);
    return updatedVariants.length > 0;
  }

  const saleVariants = product.variants.filter(row => saleUpdates.has(row.id));
  // Setting the compare-at price equal to the current price removes eligibility without showing a sale.
  const staged = saleVariants.filter(row => row.compareAtPrice === null);
  const stagedIds = new Set(staged.map(row => row.id));
  try {
    if (staged.length) {
      await updateProductVariants(product.id, staged.map(row => ({ id: row.id, compareAtPrice: row.price })));
    }
    const verify = checks?.collections.length ? product.variants.map(row => row.id) : [...saleUpdates];
    await waitForSaleExclusion(product.id, collections, verify, saleVariants.some(row => !isOnSale(row)));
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
    await checks?.beforePublish?.();
    if (updatedVariants.length) await updateProductVariants(product.id, updatedVariants);
    return updatedVariants.length > 0;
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

export async function writeCompareAtSale(handle: string, desired: { id: string; price: string; compareAtPrice: string | null }[], checks?: SaleChecks) {
  const product = checks?.expected ?? await readEditableProduct(handle);
  const wanted = new Map(desired.map(row => [row.id, row]));
  return withProductPriceEdit(product.id, async () => {
    const latest = await readEditableProduct(handle);
    if (latest.id !== product.id) throw new InvalidProductEdit("המוצר השתנה. נסו שוב.");
    if (checks) {
      const original = new Map(product.variants.map(row => [row.id, row]));
      if (original.size !== latest.variants.length || latest.variants.some(row => {
        const before = original.get(row.id);
        return !before || before.price !== row.price || before.compareAtPrice !== row.compareAtPrice;
      })) throw new InvalidProductEdit("מחירי המוצר השתנו בזמן העריכה. טענו אותו מחדש.");
    }
    const updatedVariants = latest.variants.flatMap(row => {
      const next = wanted.get(row.id);
      if (!next || (row.price === next.price && (row.compareAtPrice ?? null) === next.compareAtPrice)) return [];
      return [{
        id: row.id, price: next.price, compareAtPrice: next.compareAtPrice,
        metafields: [{ namespace: "ahim_admin", key: "manual_price", type: "boolean", value: "true" }],
      }];
    });
    return commitVariantPrices(handle, latest, updatedVariants, !!checks, checks);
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

type DesiredValue = { id?: string; name: string };
type DesiredVariant = { id?: string; values: string[]; inStock: boolean; pin: boolean };
type Desired = { options: { name: string; values: DesiredValue[] }[]; variants: DesiredVariant[] };
const optionValueId = /^gid:\/\/shopify\/ProductOptionValue\/\d+$/;
const variantIdPattern = /^gid:\/\/shopify\/ProductVariant\/\d+$/;

export function variationStamp(product: EditableProduct) {
  return JSON.stringify({
    options: product.options.map(option => ({ id: option.id, name: option.name, values: option.values })),
    variants: product.variants.map(variant => ({ id: variant.id, options: variant.selectedOptions, inStock: variant.inStock })),
  });
}

function isStandalone(product: EditableProduct) {
  return product.variants.length === 1 && product.options.length === 1 && product.options[0].name === "Title" &&
    product.options[0].values.length === 1 && product.options[0].values[0].name === "Default Title";
}

function optionKind(name: string) {
  const label = name.normalize("NFKC").trim();
  if (/size|מיד(?:ה|ות|ת)/i.test(label)) return "size" as const;
  if (/colou?r|צבע|גוון/i.test(label)) return "color" as const;
  return "text" as const;
}

function normalizeOptionValue(optionName: string, value: string) {
  try {
    if (optionKind(optionName) === "size") return normalizeSize(value);
    if (optionKind(optionName) === "color") return normalizeColor(value);
  } catch (error) {
    if (error instanceof InvalidVariations) throw new InvalidProductEdit(error.message);
    throw error;
  }
  if (typeof value !== "string" || value.length > 40 || /[\u0000-\u001f]/.test(value)) throw new InvalidProductEdit("בדקו את שם הוריאציה.");
  const label = value.normalize("NFKC").trim();
  if (!label || label === "Default Title") throw new InvalidProductEdit("בדקו את שם הוריאציה.");
  return label;
}

function axesChanged(product: EditableProduct, desired: Desired) {
  return product.options.map(option => option.name).join("\0") !== desired.options.map(option => option.name).join("\0");
}

function structureChanged(product: EditableProduct, desired: Desired) {
  if (axesChanged(product, desired) || product.variants.length !== desired.variants.length) return true;
  for (const [index, option] of desired.options.entries()) {
    const current = product.options[index].values.map(value => `${value.id}\0${value.name}`).join("|");
    const next = option.values.map(value => `${value.id ?? ""}\0${value.name}`).join("|");
    if (current !== next) return true;
  }
  return desired.variants.some(variant => {
    const current = product.variants.find(item => item.id === variant.id);
    if (!current) return true;
    return desired.options.some((option, index) => current.selectedOptions.find(item => item.name === option.name)?.value !== variant.values[index]);
  });
}

function parseDesired(form: FormData, product: EditableProduct): Desired {
  if (form.get("originalStructure") !== variationStamp(product)) {
    throw new InvalidProductEdit("הווריאציות עודכנו במקום אחר. בחרו את המוצר מחדש לפני השמירה.");
  }
  const raw = form.get("variations");
  if (typeof raw !== "string" || raw.length > 100000) throw new InvalidProductEdit("בדקו את הווריאציות.");
  let parsed: unknown;
  try { parsed = JSON.parse(raw); }
  catch { throw new InvalidProductEdit("בדקו את הווריאציות."); }
  if (!parsed || typeof parsed !== "object") throw new InvalidProductEdit("בדקו את הווריאציות.");
  const body = parsed as { options?: unknown; variants?: unknown };
  if (!Array.isArray(body.options) || !Array.isArray(body.variants) || body.options.length > 3) throw new InvalidProductEdit("בדקו את הווריאציות.");
  if (!body.variants.length) throw new InvalidProductEdit("המוצר צריך לכלול לפחות וריאציה אחת.");
  if (body.variants.length > variationLimits.combinations) throw new InvalidProductEdit(`אפשר לפרסם עד ${variationLimits.combinations} וריאציות.`);
  const options = body.options.map(option => {
    if (!option || typeof option !== "object") throw new InvalidProductEdit("בדקו את הווריאציות.");
    const record = option as { name?: unknown; values?: unknown };
    if (typeof record.name !== "string" || record.name.length > 40 || !Array.isArray(record.values)) throw new InvalidProductEdit("בדקו את הווריאציות.");
    if (!record.values.length) throw new InvalidProductEdit("בחרו לפחות ערך אחד בכל ציר שהפעלתם.");
    if (record.values.length > variationLimits.perAxis) {
      throw new InvalidProductEdit(`אפשר להוסיף עד ${variationLimits.perAxis} ערכים בכל ציר.`);
    }
    return { name: record.name, values: record.values };
  });
  const sameAxes = product.options.map(option => option.name).join("\0") === options.map(option => option.name).join("\0");
  const normalized = options.map((option, index) => {
    const known = sameAxes ? new Map(product.options[index].values.map(value => [value.id, value.name])) : new Map<string, string>();
    const seen = new Set<string>();
    const values = option.values.map(value => {
      if (!value || typeof value !== "object") throw new InvalidProductEdit("בדקו את הווריאציות.");
      const item = value as { id?: unknown; name?: unknown };
      if (typeof item.name !== "string" || (item.id !== undefined && (typeof item.id !== "string" || !optionValueId.test(item.id)))) {
        throw new InvalidProductEdit("בדקו את הווריאציות.");
      }
      const current = typeof item.id === "string" ? known.get(item.id) : undefined;
      if (typeof item.id === "string" && sameAxes && current === undefined) throw new InvalidProductEdit("ערך הוריאציה השתנה. בחרו את המוצר מחדש.");
      const name = current === item.name ? current : normalizeOptionValue(option.name, item.name);
      if (seen.has(name)) throw new InvalidProductEdit("אותו ערך מופיע פעמיים.");
      seen.add(name);
      return { ...(typeof item.id === "string" ? { id: item.id } : {}), name };
    });
    return { name: option.name, values };
  });
  const finalized = { options: normalized };
  if (!sameAxes) {
    if (!isStandalone(product)) throw new InvalidProductEdit("אפשר להוסיף מידות וצבעים למוצר בלי וריאציות. במוצר עם וריאציות עורכים את הערכים הקיימים.");
    const allowed = ["צבע", "מידה"];
    const names = finalized.options.map(option => option.name);
    if (names.some(name => !allowed.includes(name)) || new Set(names).size !== names.length || names.join("\0") !== allowed.filter(name => names.includes(name)).join("\0")) {
      throw new InvalidProductEdit("אפשר להוסיף צבעים, מידות, או את שניהם.");
    }
    if (finalized.options.some(option => option.values.some(value => value.id))) throw new InvalidProductEdit("בדקו את הווריאציות.");
  } else {
    finalized.options.forEach((option, index) => {
      for (const value of option.values) {
        if (value.id) continue;
        const owner = product.options[index].values.find(existing => existing.name === value.name);
        if (owner && option.values.some(item => item.id === owner.id && item.name === owner.name)) throw new InvalidProductEdit("הערך כבר קיים.");
        if (owner && !option.values.some(item => item.id === owner.id)) throw new InvalidProductEdit("הערך כבר קיים. רעננו את המוצר ונסו שוב.");
      }
    });
  }
  const knownVariants = new Set(product.variants.map(variant => variant.id));
  const seenIds = new Set<string>();
  const seenCombos = new Set<string>();
  const variants = body.variants.map(variant => {
    if (!variant || typeof variant !== "object") throw new InvalidProductEdit("בדקו את הווריאציות.");
    const record = variant as { id?: unknown; values?: unknown; inStock?: unknown; pin?: unknown };
    if (record.id !== undefined && (typeof record.id !== "string" || !variantIdPattern.test(record.id) || !knownVariants.has(record.id) || seenIds.has(record.id))) {
      throw new InvalidProductEdit("הווריאציה השתנתה. בחרו את המוצר מחדש.");
    }
    if (typeof record.id === "string") seenIds.add(record.id);
    if (!Array.isArray(record.values) || record.values.length !== finalized.options.length || record.values.some(value => typeof value !== "string") ||
      typeof record.inStock !== "boolean" || typeof record.pin !== "boolean") throw new InvalidProductEdit("בדקו את הווריאציות.");
    const values = record.values.map((value, index) => {
      const option = finalized.options[index];
      if (option.values.some(item => item.name === value)) return value as string;
      const name = normalizeOptionValue(option.name, value as string);
      if (!option.values.some(item => item.name === name)) throw new InvalidProductEdit("בחרו ערך מתוך רשימת הוריאציות.");
      return name;
    });
    const key = values.join("\0");
    if (seenCombos.has(key)) throw new InvalidProductEdit("אותה וריאציה מופיעה פעמיים.");
    seenCombos.add(key);
    return { ...(typeof record.id === "string" ? { id: record.id } : {}), values, inStock: record.inStock, pin: record.pin };
  });
  return { options: finalized.options, variants };
}

async function saveVariations(handle: string, product: EditableProduct, form: FormData) {
  const desired = parseDesired(form, product);
  const changed = structureChanged(product, desired);
  if (changed && axesChanged(product, desired)) await replaceAxes(product, desired);
  else if (changed) await editVariationValues(handle, product, desired);
  const latest = await readEditableProduct(handle);
  if (latest.id !== product.id) throw new InvalidProductEdit("המוצר השתנה. בחרו אותו מחדש.");
  const stockChanged = await applyStock(latest, desired);
  if (changed) await markManualVariations(product.id);
  return changed || stockChanged;
}

async function replaceAxes(product: EditableProduct, desired: Desired) {
  const source = product.variants[0];
  if (!desired.variants.some(variant => variant.id === source.id)) desired.variants[0] = { ...desired.variants[0], id: source.id };
  const { productSet } = await adminGraphQL<{ productSet: Result & { product: { id: string } | null } }>(
    `mutation ReplaceVariationAxes($input: ProductSetInput!) {
      productSet(input: $input, synchronous: true) { product { id } userErrors { message } }
    }`, {
      input: {
        id: product.id,
        productOptions: desired.options.map(option => ({ name: option.name, values: option.values.map(value => ({ name: value.name })) })),
        variants: desired.variants.map(variant => ({
          ...(variant.id === source.id ? { id: source.id, sku: source.sku ?? "" } : {}),
          optionValues: desired.options.map((option, index) => ({ optionName: option.name, name: variant.values[index] })),
          price: source.price,
          compareAtPrice: source.compareAtPrice,
          inventoryPolicy: variant.inStock ? "CONTINUE" : "DENY",
          inventoryItem: { tracked: variant.inStock ? source.tracked : true, requiresShipping: true, ...(variant.id === source.id && source.sku ? { sku: source.sku } : {}) },
        })),
      },
    });
  checkResult(productSet);
  if (productSet.product?.id !== product.id) throw new Error("Shopify לא אישרה את עדכון הווריאציות.");
}

async function editVariationValues(handle: string, product: EditableProduct, desired: Desired) {
  let optionsChanged = false;
  for (const [index, option] of desired.options.entries()) {
    const current = product.options[index];
    const optionValuesToUpdate = option.values.flatMap(value => {
      const previous = value.id ? current.values.find(item => item.id === value.id) : undefined;
      return previous && previous.name !== value.name ? [{ id: value.id as string, name: value.name }] : [];
    });
    const optionValuesToAdd = option.values.filter(value => !value.id).map(value => ({ name: value.name }));
    if (!optionValuesToUpdate.length && !optionValuesToAdd.length) continue;
    optionsChanged = true;
    await updateOption(product.id, current.id, {
      ...(optionValuesToUpdate.length && { optionValuesToUpdate }),
      ...(optionValuesToAdd.length && { optionValuesToAdd }),
    });
  }
  const current = optionsChanged ? await readEditableProduct(handle) : product;
  if (current.id !== product.id) throw new InvalidProductEdit("המוצר השתנה. בחרו אותו מחדש.");
  const created = desired.variants.filter(variant => !variant.id);
  if (created.length) await createVariants(current, desired, created);
  const moved = desired.variants.flatMap(variant => {
    if (!variant.id) return [];
    const existing = current.variants.find(item => item.id === variant.id);
    if (!existing) throw new InvalidProductEdit("הווריאציה השתנתה. בחרו את המוצר מחדש.");
    const same = desired.options.every((option, index) => existing.selectedOptions.find(item => item.name === option.name)?.value === variant.values[index]);
    return same ? [] : [{ id: variant.id, optionValues: desired.options.map((option, index) => ({ optionName: option.name, name: variant.values[index] })) }];
  });
  if (moved.length) await updateProductVariants(product.id, moved);
  const keep = new Set(desired.variants.flatMap(variant => variant.id ? [variant.id] : []));
  const removed = current.variants.filter(variant => !keep.has(variant.id)).map(variant => variant.id);
  if (removed.length) {
    if (removed.length >= current.variants.length && !created.length) throw new InvalidProductEdit("המוצר צריך לכלול לפחות וריאציה אחת.");
    await deleteVariants(product.id, removed);
  }
  for (const [index, option] of desired.options.entries()) {
    const keepIds = new Set(option.values.flatMap(value => value.id ? [value.id] : []));
    const optionValuesToDelete = product.options[index].values.filter(value => !keepIds.has(value.id)).map(value => value.id);
    if (optionValuesToDelete.length) await updateOption(product.id, product.options[index].id, { optionValuesToDelete });
  }
}

async function updateOption(productId: string, optionId: string, change: {
  optionValuesToAdd?: { name: string }[]; optionValuesToUpdate?: { id: string; name: string }[]; optionValuesToDelete?: string[];
}) {
  const { productOptionUpdate } = await adminGraphQL<{ productOptionUpdate: Result }>(
    `mutation UpdateVariationOption($productId: ID!, $option: OptionUpdateInput!, $optionValuesToAdd: [OptionValueCreateInput!], $optionValuesToUpdate: [OptionValueUpdateInput!], $optionValuesToDelete: [ID!]) {
      productOptionUpdate(productId: $productId, option: $option, optionValuesToAdd: $optionValuesToAdd, optionValuesToUpdate: $optionValuesToUpdate, optionValuesToDelete: $optionValuesToDelete, variantStrategy: LEAVE_AS_IS) {
        userErrors { message }
      }
    }`, { productId, option: { id: optionId }, ...change });
  checkResult(productOptionUpdate);
}

function referenceVariant(product: EditableProduct, names: string[], values: string[]) {
  let best = product.variants[0];
  let score = -1;
  for (const variant of product.variants) {
    const matches = names.filter((name, index) => variant.selectedOptions.find(option => option.name === name)?.value === values[index]).length;
    if (matches > score) { score = matches; best = variant; }
  }
  return best;
}

async function createVariants(product: EditableProduct, desired: Desired, variants: DesiredVariant[]) {
  const names = desired.options.map(option => option.name);
  const input = variants.map(variant => {
    const source = referenceVariant(product, names, variant.values);
    return {
      price: source.price, compareAtPrice: source.compareAtPrice,
      inventoryPolicy: variant.inStock ? "CONTINUE" : "DENY",
      inventoryItem: { tracked: variant.inStock ? source.tracked : true, requiresShipping: true },
      optionValues: names.map((optionName, index) => ({ optionName, name: variant.values[index] })),
    };
  });
  const { productVariantsBulkCreate } = await adminGraphQL<{ productVariantsBulkCreate: Result & { productVariants: { id: string }[] | null } }>(
    `mutation CreateVariationVariants($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkCreate(productId: $productId, variants: $variants) { productVariants { id } userErrors { message } }
    }`, { productId: product.id, variants: input });
  checkResult(productVariantsBulkCreate);
  if (productVariantsBulkCreate.productVariants?.length !== input.length) throw new Error("Shopify לא אישרה את יצירת הווריאציות.");
}

async function deleteVariants(productId: string, variantsIds: string[]) {
  const { productVariantsBulkDelete } = await adminGraphQL<{ productVariantsBulkDelete: Result }>(
    `mutation DeleteVariationVariants($productId: ID!, $variantsIds: [ID!]!) {
      productVariantsBulkDelete(productId: $productId, variantsIds: $variantsIds) { userErrors { message } }
    }`, { productId, variantsIds });
  checkResult(productVariantsBulkDelete);
}

function pairVariants(product: EditableProduct, desired: Desired) {
  const remaining = [...desired.variants];
  const pairs = product.variants.map(variant => {
    const values = desired.options.map(option => variant.selectedOptions.find(item => item.name === option.name)?.value ?? "").join("\0");
    const byId = remaining.findIndex(item => item.id === variant.id);
    const index = byId >= 0 ? byId : remaining.findIndex(item => item.values.join("\0") === values);
    if (index < 0) throw new InvalidProductEdit("הווריאציות שנוצרו לא תואמות את הבקשה. רעננו את המוצר.");
    const [matched] = remaining.splice(index, 1);
    return { variant, desired: matched };
  });
  if (remaining.length) throw new InvalidProductEdit("הווריאציות שנוצרו לא תואמות את הבקשה. רעננו את המוצר.");
  return pairs;
}

async function applyStock(product: EditableProduct, desired: Desired) {
  const updates: VariantUpdate[] = [];
  const clear: string[] = [];
  for (const { variant, desired: wanted } of pairVariants(product, desired)) {
    if (!wanted.pin && variant.inStock === wanted.inStock) continue;
    const policy = wanted.inStock ? "CONTINUE" : "DENY";
    const tracked = wanted.inStock ? variant.tracked : true;
    updates.push({
      id: variant.id,
      ...((variant.inventoryPolicy !== policy || variant.tracked !== tracked) && { inventoryPolicy: policy, inventoryItem: { tracked } }),
      metafields: [manualStock],
    });
    if (!wanted.inStock) clear.push(variant.inventoryItemId);
  }
  if (updates.length) await updateProductVariants(product.id, updates);
  if (clear.length) await clearAvailable(clear);
  return updates.length > 0;
}

async function clearAvailable(inventoryItemIds: string[]) {
  const ids = [...new Set(inventoryItemIds)];
  if (ids.some(id => !id)) throw new InvalidProductEdit("לא נמצא פריט מלאי לעדכון.");
  const { locations } = await adminGraphQL<{ locations: { nodes: { id: string }[] } }>(
    `query StockLocations { locations(first: 20) { nodes { id } } }`, {});
  const locationId = locations.nodes[0]?.id;
  if (!locationId) throw new InvalidProductEdit("לא נמצא מיקום מלאי בחנות.");
  const { nodes } = await adminGraphQL<{ nodes: ({ id: string; inventoryLevels: { nodes: { location: { id: string } }[] } } | null)[] }>(
    `query VariantInventory($ids: [ID!]!) { nodes(ids: $ids) { ... on InventoryItem { id inventoryLevels(first: 20) { nodes { location { id } } } } } }`,
    { ids });
  const levels = new Map(nodes.flatMap(node => node ? [[node.id, node.inventoryLevels.nodes.map(level => level.location.id)] as const] : []));
  const quantities = ids.flatMap(inventoryItemId => (levels.get(inventoryItemId) ?? []).map(stockedAt => ({
    inventoryItemId, locationId: stockedAt, quantity: 0, changeFromQuantity: null,
  })));
  for (let index = 0; index < quantities.length; index += 200) await setQuantities(quantities.slice(index, index + 200));
  for (const inventoryItemId of ids.filter(id => !(levels.get(id)?.length))) {
    const { inventoryActivate } = await adminGraphQL<{ inventoryActivate: Result }>(
      `mutation ActivateOutOfStock($inventoryItemId: ID!, $locationId: ID!) {
        inventoryActivate(inventoryItemId: $inventoryItemId, locationId: $locationId, available: 0) { userErrors { message } }
      }`, { inventoryItemId, locationId });
    checkResult(inventoryActivate);
  }
}

async function setQuantities(quantities: { inventoryItemId: string; locationId: string; quantity: number; changeFromQuantity: null }[]) {
  const { inventorySetQuantities } = await adminGraphQL<{ inventorySetQuantities: Result }>(
    `mutation SetVariantStock($input: InventorySetQuantitiesInput!, $idempotencyKey: String!) {
      inventorySetQuantities(input: $input) @idempotent(key: $idempotencyKey) { userErrors { message } }
    }`, { idempotencyKey: randomUUID(), input: { name: "available", reason: "correction", quantities } });
  checkResult(inventorySetQuantities);
}

async function markManualVariations(id: string) {
  const { productUpdate } = await adminGraphQL<{ productUpdate: Result & { product: { id: string } | null } }>(
    `mutation MarkManualVariations($product: ProductUpdateInput!) {
      productUpdate(product: $product) { product { id } userErrors { message } }
    }`, { product: { id, metafields: [{ namespace: "ahim_admin", key: "manual_variations", type: "boolean", value: "true" }] } });
  checkResult(productUpdate);
  if (!productUpdate.product) throw new Error("Shopify לא אישרה את שמירת הווריאציות.");
}

async function deleteProduct(product: EditableProduct) {
  const { productDelete } = await adminGraphQL<{ productDelete: Result & { deletedProductId: string | null } }>(
    `mutation DeleteCatalogProduct($input: ProductDeleteInput!) {
      productDelete(input: $input, synchronous: true) { deletedProductId userErrors { message } }
    }`, { input: { id: product.id } });
  checkResult(productDelete);
  if (productDelete.deletedProductId !== product.id) throw new Error("Shopify לא אישרה את מחיקת המוצר.");
  return true;
}
