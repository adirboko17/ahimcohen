import type { Category, Product } from "./catalog";

type SearchHit = { product: Product; color?: string; size?: string; image?: string; sku?: string };

const finals: Record<string, string> = { ך: "כ", ם: "מ", ן: "נ", ף: "פ", ץ: "צ" };

const normalize = (text: string) => text.toLowerCase()
  .replace(/[\u0591-\u05C7]/gu, "")
  .replace(/[ךםןףץ]/gu, (c) => finals[c])
  .replace(/["'`״׳]/gu, "")
  .replace(/[^\p{L}\p{N}]+/gu, " ")
  .trim();
const compact = (text: string) => normalize(text).replace(/ /g, "");
const words = (text: string) => text ? text.split(" ") : [];

// Hebrew attaches ו/ה/ב/ל as prefixes and inflects plurals, so "הנעליים" should still find "נעלי עבודה".
// מ/ש/כ are left out because too many catalog words start with them (מגף, שחור, כפפות).
function forms(token: string) {
  const result = [token];
  const hebrew = /^[\u05D0-\u05EA]+$/u.test(token);
  if (!hebrew) return result;
  if (token.length >= 4 && "והבל".includes(token[0])) result.push(token.slice(1));
  for (const form of [...result]) {
    const stem = form.length >= 5 && /(ימ|ות)$/u.test(form) ? form.slice(0, -2) : form.length >= 4 && /[הי]$/u.test(form) ? form.slice(0, -1) : "";
    if (stem) result.push(stem);
  }
  return result;
}

function withinOneEdit(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (i === a.length || i === b.length) return true;
  const rest = (x: number, y: number) => a.slice(i + x) === b.slice(i + y);
  return rest(1, 1) || rest(1, 0) || rest(0, 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && rest(2, 2));
}

function wordScore(token: string, list: string[]) {
  let best = 0;
  for (const form of forms(token)) {
    for (const word of list) {
      if (word === form) return 3;
      if (word.startsWith(form)) best = Math.max(best, form === token ? 2.5 : 2);
      else if (form === token && form.length >= 2 && word.includes(form)) best = Math.max(best, 1);
    }
  }
  if (best || token.length < 4) return best;
  for (const word of list) {
    if (word[0] !== token[0]) continue;
    if (withinOneEdit(token, word) || [-1, 0, 1].some(d => word.length >= token.length + d && withinOneEdit(token, word.slice(0, token.length + d)))) return 0.5;
  }
  return 0;
}

type Entry = {
  product: Product;
  name: string;
  nameWords: string[];
  otherWords: string[];
  compactName: string;
  skus: { sku: string; key: string }[];
  colors: { color: string; words: string[] }[];
};

let cache: { products: Product[]; category: (id: string) => Category | undefined; entries: Entry[] } | undefined;

function entries(products: Product[], category: (id: string) => Category | undefined) {
  if (cache?.products === products && cache.category === category) return cache.entries;
  const built = products.map((product): Entry => {
    const name = normalize(product.name);
    const skus = [product.sku, ...(product.choices ?? []).map(v => v.sku)]
      .filter((sku): sku is string => !!sku)
      .map(sku => ({ sku, key: compact(sku) }));
    const other = [product.brand, product.shopifyVendor, category(product.cat)?.name, product.sub, ...(product.subs ?? []), ...(product.std ?? []),
      ...skus.map(s => s.sku), ...product.colors];
    return {
      product, name, nameWords: words(name), compactName: name.replace(/ /g, ""),
      otherWords: words(normalize(other.filter(Boolean).join(" "))),
      skus,
      colors: product.colors.map(color => ({ color, words: words(normalize(color)) })),
    };
  });
  cache = { products, category, entries: built };
  return built;
}

function skuMatch(entry: Entry, key: string) {
  if (key.length < 2 || !/\d/.test(key)) return 0;
  let best = 0;
  for (const { key: sku } of entry.skus) {
    if (sku === key) return 100;
    if (sku.startsWith(key)) best = Math.max(best, 60);
    else if (key.length >= 3 && sku.includes(key)) best = Math.max(best, 30);
  }
  return best;
}

function variantHit(product: Product, key: string): Partial<SearchHit> {
  const choices = (product.choices ?? []).filter(v => v.sku);
  const exact = choices.filter(v => compact(v.sku!) === key);
  const matching = exact.length ? exact : choices.filter(v => compact(v.sku!).startsWith(key));
  if (!matching.length || (!exact.length && matching.length === choices.length)) return {};
  const [first] = matching;
  const color = matching.every(v => v.color === first.color) ? first.color : undefined;
  return { color, size: matching.length === 1 ? first.size : undefined, image: color ? first.image : undefined, sku: first.sku };
}

function colorHit(entry: Entry, tokens: string[]): Partial<SearchHit> {
  const { product } = entry;
  if (product.colors.length < 2) return {};
  const match = entry.colors.find(c => tokens.some(t => t.length >= 2 && wordScore(t, c.words) >= 2 && wordScore(t, entry.nameWords) < 2.5));
  if (!match) return {};
  const image = product.colorGalleries?.[match.color]?.[0] ?? product.choices?.find(v => v.color === match.color && v.image)?.image;
  return { color: match.color, image };
}

export function searchCatalogProducts(products: Product[], category: (id: string) => Category | undefined, query: string): SearchHit[] {
  const term = normalize(query);
  if (!term) return [];
  const tokens = words(term);
  const key = term.replace(/ /g, "");
  const scored: { hit: SearchHit; score: number; index: number }[] = [];

  entries(products, category).forEach((entry, index) => {
    const sku = skuMatch(entry, key);
    let score = sku;
    let matched = sku > 0;
    if (!matched) {
      let total = 0;
      for (const token of tokens) {
        const inName = wordScore(token, entry.nameWords);
        const inOther = wordScore(token, entry.otherWords) * 0.6;
        const best = Math.max(inName, inOther);
        if (!best) { total = 0; break; }
        total += best;
      }
      if (total) { matched = true; score = total * 5; }
      else if (key.length >= 3 && entry.compactName.includes(key)) { matched = true; score = 8; }
    }
    if (!matched) return;
    if (entry.name === term) score += 50;
    else if (entry.name.startsWith(term)) score += 20;
    else if (tokens.length > 1 && entry.name.includes(term)) score += 10;
    if (entry.product.best) score += 1;
    const extra = sku ? variantHit(entry.product, key) : colorHit(entry, tokens);
    scored.push({ hit: { product: entry.product, ...extra }, score, index });
  });

  return scored.sort((a, b) => b.score - a.score || a.index - b.index).map(s => s.hit);
}
