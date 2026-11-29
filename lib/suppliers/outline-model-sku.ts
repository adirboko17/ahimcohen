export const outlineDomain = "www.outline.co.il";

// Outline uses the same title code on another model for these two products.
const conflictingTitleCodes = new Map([["33588", "A5562"], ["36024", "S9260"]]);
const code = "(?=[A-Z0-9-]*[0-9])(?:[A-Z][A-Z0-9-]{1,16}|[0-9]{5,6})";
const leadingCode = new RegExp(`^(${code})\\s*\\|`, "i");
const trailingCode = new RegExp(`·\\s*דגם\\s+(${code})$`, "i");

export function outlineModelSku(sourceId: string, title: string) {
  const name = title.trim();
  const sku = (leadingCode.exec(name) ?? trailingCode.exec(name))?.[1];
  return sku && sku.toUpperCase() !== conflictingTitleCodes.get(sourceId) ? sku : undefined;
}

export function outlineSourceId(handle: string) {
  // The import handle uses the first 16 hex characters of the supplier domain's SHA-256.
  return /^ahim-88aed4bee3453b51-(\d+)$/.exec(handle)?.[1];
}
