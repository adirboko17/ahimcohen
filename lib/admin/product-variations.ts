import { colorLabel, colorMappingKey } from "@/lib/colors";
import { sizeLabel, uniqueSizes } from "@/lib/sizes";

export class InvalidVariations extends Error {}

export const variationLimits = { perAxis: 40, combinations: 200 } as const;

function clean(value: string, kind: "מידה" | "צבע") {
  if (value.length > 40) {
    throw new InvalidVariations(kind === "מידה" ? "שם המידה יכול להכיל עד 40 תווים." : "שם הצבע יכול להכיל עד 40 תווים.");
  }
  if (/[\u0000-\u001f]/.test(value)) throw new InvalidVariations(`בדקו את שם ה${kind}.`);
  return value.trim();
}

export function normalizeSize(value: string) {
  const label = sizeLabel(clean(value, "מידה"));
  if (!label) throw new InvalidVariations("הזינו שם מידה.");
  return label;
}

export function normalizeColor(value: string) {
  const label = colorLabel(clean(value, "צבע"));
  if (!label || label === "Default Title") throw new InvalidVariations("הזינו שם צבע.");
  return label;
}

function column(form: FormData, key: "size" | "color", normalize: (value: string) => string) {
  const raw = form.getAll(key);
  const axis = key === "size" ? "מידות" : "צבעים";
  if (raw.length > variationLimits.perAxis) throw new InvalidVariations(`אפשר להוסיף עד ${variationLimits.perAxis} ${axis}.`);
  return raw.map((item) => {
    if (typeof item !== "string") throw new InvalidVariations("בדקו את הווריאציות.");
    return normalize(item);
  });
}

export function readProductVariations(form: FormData) {
  const sizes = uniqueSizes(column(form, "size", normalizeSize));
  const colors: string[] = [];
  const seen = new Set<string>();
  for (const label of column(form, "color", normalizeColor)) {
    const id = colorMappingKey(label);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    colors.push(label);
  }
  const combinations = Math.max(sizes.length, 1) * Math.max(colors.length, 1);
  if ((sizes.length || colors.length) && combinations > variationLimits.combinations) {
    throw new InvalidVariations(`אפשר לפרסם עד ${variationLimits.combinations} שילובים של מידה וצבע.`);
  }
  return { sizes, colors };
}
