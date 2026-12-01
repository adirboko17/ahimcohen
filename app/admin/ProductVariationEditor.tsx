"use client";

import { useState } from "react";
import { ProductVariationsPicker } from "./ProductVariationsPicker";
import { InvalidVariations, normalizeColor, normalizeSize } from "@/lib/admin/product-variations";
import type { readEditableProduct } from "@/lib/admin/edit-product";
import { AdminForm } from "@/components/AdminControls";

type Product = Awaited<ReturnType<typeof readEditableProduct>>;
type ValueDraft = { key: string; id?: string; name: string };
type VariantDraft = { key: string; id?: string; valueKeys: string[]; inStock: boolean; pin: boolean };
type Model = { options: { name: string; values: ValueDraft[] }[]; variants: VariantDraft[] };
const limit = 200;

function standalone(product: Product) {
  return product.variants.length === 1 && product.options.length === 1 && product.options[0].name === "Title" &&
    product.options[0].values.length === 1 && product.options[0].values[0].name === "Default Title";
}

function variationStamp(product: Product) {
  return JSON.stringify({
    options: product.options.map(option => ({ id: option.id, name: option.name, values: option.values })),
    variants: product.variants.map(variant => ({ id: variant.id, options: variant.selectedOptions, inStock: variant.inStock })),
  });
}

function createModel(product: Product): Model {
  const options = product.options.map(option => ({
    name: option.name,
    values: option.values.map(value => ({ key: value.id, id: value.id, name: value.name })),
  }));
  const keys = new Map(options.flatMap(option => option.values.map(value => [`${option.name}\0${value.name}`, value.key])));
  return {
    options,
    variants: product.variants.map(variant => ({
      key: variant.id, id: variant.id, pin: false, inStock: variant.inStock,
      valueKeys: options.map(option => keys.get(`${option.name}\0${variant.selectedOptions.find(item => item.name === option.name)?.value}`) ?? ""),
    })),
  };
}

function combinations(options: Model["options"]) {
  return options.reduce<string[][]>((rows, option) => rows.flatMap(row => option.values.map(value => [...row, value.key])), [[]]);
}

function optionKind(name: string) {
  const label = name.normalize("NFKC").trim();
  if (/size|מיד(?:ה|ות|ת)/i.test(label)) return "size" as const;
  if (/colou?r|צבע|גוון/i.test(label)) return "color" as const;
  return "text" as const;
}

function cleanValue(optionName: string, value: string) {
  if (optionKind(optionName) === "size") return normalizeSize(value);
  if (optionKind(optionName) === "color") return normalizeColor(value);
  const label = value.normalize("NFKC").trim();
  if (!label || label.length > 40) throw new InvalidVariations("בדקו את שם הוריאציה.");
  return label;
}

function payload(model: Model) {
  const names = new Map(model.options.flatMap(option => option.values.map(value => [value.key, value.name])));
  return JSON.stringify({
    options: model.options.map(option => ({
      name: option.name,
      values: option.values.map(value => ({ ...(value.id ? { id: value.id } : {}), name: value.name })),
    })),
    variants: model.variants.map(variant => ({
      ...(variant.id ? { id: variant.id } : {}),
      values: variant.valueKeys.map(key => names.get(key) ?? ""),
      inStock: variant.inStock, pin: variant.pin,
    })),
  });
}

function pickerModel(origin: Product["variants"][number], colorsOn: boolean, sizesOn: boolean, colors: string[], sizes: string[], previous: Model): Model | "too-many" | null {
  const options = [
    ...(colorsOn ? [{ name: "צבע", values: colors.map(name => ({ key: `color:${name}`, name })) }] : []),
    ...(sizesOn ? [{ name: "מידה", values: sizes.map(name => ({ key: `size:${name}`, name })) }] : []),
  ];
  if (!options.length || options.some(option => !option.values.length)) return null;
  const previousStock = new Map(previous.variants.map(variant => [variant.key, variant]));
  const inherited = previous.variants.length === 1 ? previous.variants[0].inStock : origin.inStock;
  const variants = combinations(options).map((valueKeys, index) => {
    const key = valueKeys.join("|");
    const old = previousStock.get(key);
    return { key, ...(index === 0 ? { id: origin.id } : {}), valueKeys, inStock: old?.inStock ?? inherited, pin: true };
  });
  return variants.length > limit ? "too-many" as const : { options, variants };
}

export function ProductVariationEditor({ product, handle, onSaved }: { product: Product; handle: string; onSaved: () => void }) {
  const single = standalone(product);
  const base = createModel(product);
  const stamp = variationStamp(product);
  const [seen, setSeen] = useState(stamp);
  const [adding, setAdding] = useState(false);
  const [sizesOn, setSizesOn] = useState(false);
  const [colorsOn, setColorsOn] = useState(false);
  const [sizes, setSizes] = useState<string[]>([]);
  const [colors, setColors] = useState<string[]>([]);
  const [model, setModel] = useState(base);
  const [note, setNote] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  if (seen !== stamp) {
    setSeen(stamp);
    setAdding(false);
    setSizesOn(false);
    setColorsOn(false);
    setSizes([]);
    setColors([]);
    setModel(base);
    setNote("");
    setDrafts({});
  }
  const picked = single && adding ? pickerModel(product.variants[0], colorsOn, sizesOn, colors, sizes, model) : null;
  const generated = picked && picked !== "too-many" ? picked : null;
  const tooMany = picked === "too-many";
  const incomplete = adding && ((sizesOn && !sizes.length) || (colorsOn && !colors.length));
  const active = generated ?? model;
  const allIn = active.variants.length > 0 && active.variants.every(variant => variant.inStock);
  const allOut = active.variants.length > 0 && active.variants.every(variant => !variant.inStock);
  const blocked = adding && ((sizesOn && !sizes.length) || (colorsOn && !colors.length) || (!sizesOn && !colorsOn ? false : !generated));

  function update(next: Model) {
    setModel(next);
    setNote("");
  }

  function setAll(inStock: boolean) {
    const next = { ...active, variants: active.variants.map(variant => ({ ...variant, inStock, pin: true })) };
    if (generated) setModel(next);
    else update(next);
  }

  function setOne(key: string, inStock: boolean) {
    const next = { ...active, variants: active.variants.map(variant => variant.key === key ? { ...variant, inStock, pin: true } : variant) };
    setModel(next);
  }

  function addValue(optionIndex: number) {
    const option = model.options[optionIndex];
    let name: string;
    try { name = cleanValue(option.name, drafts[option.name] ?? ""); }
    catch (error) {
      setNote(error instanceof InvalidVariations ? error.message : "בדקו את שם הוריאציה.");
      return;
    }
    if (option.values.some(value => value.name === name)) { setNote("הערך כבר ברשימה."); return; }
    const key = `new:${option.name}:${name}`;
    const options = model.options.map((item, index) => index === optionIndex ? { ...item, values: [...item.values, { key, name }] } : item);
    const existing = new Set(model.variants.map(variant => variant.valueKeys.join("|")));
    const added = combinations(options).filter(combo => combo[optionIndex] === key && !existing.has(combo.join("|"))).map(valueKeys => ({
      key: valueKeys.join("|"), valueKeys, inStock: model.variants[0]?.inStock ?? true, pin: true,
    }));
    if (model.variants.length + added.length > limit) { setNote(`אפשר לפרסם עד ${limit} וריאציות.`); return; }
    update({ options, variants: [...model.variants, ...added] });
    setDrafts(current => ({ ...current, [option.name]: "" }));
  }

  function removeVariant(key: string) {
    if (model.variants.length === 1) { setNote("אי אפשר למחוק את הווריאציה האחרונה. אפשר למחוק את המוצר."); return; }
    const variants = model.variants.filter(variant => variant.key !== key);
    const used = new Set(variants.flatMap(variant => variant.valueKeys));
    const options = model.options.map(option => ({ ...option, values: option.values.filter(value => used.has(value.key)) }));
    if (options.some(option => !option.values.length)) { setNote("אי אפשר להסיר את הערך האחרון בציר."); return; }
    update({ options, variants });
  }

  const names = new Map(active.options.flatMap(option => option.values.map(value => [value.key, value.name])));
  return <section className="admin-panel admin-editor" aria-labelledby="product-variations-title">
    <header className="admin-bundle-editor-header"><h2 id="product-variations-title">וריאציות ומלאי</h2></header>
    <AdminForm section="edit-product" operation="variations" endpoint="/admin/products/edit" onSaved={onSaved} submitLabel="שמירת וריאציות ומלאי">
      <input type="hidden" name="handle" value={handle} />
      <input type="hidden" name="productId" value={product.id} />
      <input type="hidden" name="originalStructure" value={variationStamp(product)} />
      <input type="hidden" name="variations" value={tooMany ? JSON.stringify({ options: [{ name: "מידה", values: [{ name: "S" }] }], variants: Array.from({ length: limit + 1 }, () => ({})) }) : incomplete ? JSON.stringify({
        options: [...(colorsOn ? [{ name: "צבע", values: [] }] : []), ...(sizesOn ? [{ name: "מידה", values: [] }] : [])],
        variants: [{ inStock: true, pin: false, values: [] }],
      }) : payload(active)} />
      <div className="admin-stock-actions">
        <button type="button" className="btn btn-line" aria-pressed={allIn} onClick={() => setAll(true)}>כל המוצר במלאי</button>
        <button type="button" className="btn btn-line" aria-pressed={allOut} onClick={() => setAll(false)}>כל המוצר לא במלאי</button>
      </div>
      <p className="admin-hint">סימון מלאי ידני נשמר גם בעדכון הבא מהספק. מחיר של וריאציה חדשה מועתק מווריאציה קיימת, ואפשר לשנות אותו אחר כך.</p>
      {single && !adding && <div className="admin-variation-row">
        <strong>מוצר ללא וריאציות</strong>
        <label className="admin-check">{active.variants[0]?.inStock ? "במלאי" : "לא במלאי"}
          <input type="checkbox" checked={active.variants[0]?.inStock ?? false} onChange={event => setOne(active.variants[0].key, event.target.checked)} />
        </label>
        <button type="button" className="btn btn-line" onClick={() => setAdding(true)}>הוספת מידות או צבעים</button>
      </div>}
      {single && adding && <>
        <ProductVariationsPicker sizesOn={sizesOn} colorsOn={colorsOn} sizes={sizes} colors={colors}
          onSizesOn={setSizesOn} onColorsOn={setColorsOn} onSizes={setSizes} onColors={setColors} />
        <button type="button" className="btn btn-line" onClick={() => { setAdding(false); setModel(base); setNote(""); }}>ביטול הוספת הוריאציות</button>
      </>}
      {!single && <div className="admin-variation-axes">
        {model.options.map((option, optionIndex) => <div className="admin-variation-axis" key={option.name}>
          <h3>{option.name}</h3>
          <div className="admin-variation-values">
            {option.values.map(value => <label key={value.key}>
              <input aria-label={`${option.name} ${value.name}`} value={value.name} maxLength={40}
                onChange={event => update({ ...model, options: model.options.map((item, index) => index === optionIndex ? {
                  ...item, values: item.values.map(current => current.key === value.key ? { ...current, name: event.target.value } : current),
                } : item) })} />
              <button type="button" className="admin-remove" aria-label={`הסרת ${value.name}`} onClick={() => {
                const variants = model.variants.filter(variant => variant.valueKeys[optionIndex] !== value.key);
                if (!variants.length) { setNote("אי אפשר להסיר את הערך האחרון."); return; }
                const options = model.options.map((item, index) => index === optionIndex ? { ...item, values: item.values.filter(current => current.key !== value.key) } : item);
                update({ options, variants });
              }}>×</button>
            </label>)}
          </div>
          <div className="np-add-line">
            <input value={drafts[option.name] ?? ""} maxLength={40} aria-label={`הוספת ${option.name}`} placeholder={`הוספת ${option.name}`}
              onChange={event => setDrafts(current => ({ ...current, [option.name]: event.target.value }))}
              onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addValue(optionIndex); } }} />
            <button type="button" className="btn btn-line" onClick={() => addValue(optionIndex)}>הוספה</button>
          </div>
        </div>)}
      </div>}
      {(generated || !single) && <ul className="admin-variation-list">
        {active.variants.map(variant => {
          const label = variant.valueKeys.map(key => names.get(key)).filter(name => name && name !== "Default Title").join(" · ") || "וריאציה";
          return <li className="admin-variation-row" key={variant.key}>
            <strong>{label}</strong>
            <label className="admin-check">{variant.inStock ? "במלאי" : "לא במלאי"}
              <input type="checkbox" checked={variant.inStock} onChange={event => setOne(variant.key, event.target.checked)} />
            </label>
            {!single && <button type="button" className="admin-remove" onClick={() => removeVariant(variant.key)}>מחיקה</button>}
          </li>;
        })}
      </ul>}
      {generated && <p className="admin-hint">אחרי השמירה אפשר למחוק שילוב בודד, למשל מידה אחת של צבע מסוים.</p>}
      {note && <p className="admin-feedback" role="status">{note}</p>}
      {tooMany && <p className="admin-feedback" role="status">אפשר לפרסם עד {limit} וריאציות.</p>}
      {incomplete && <p className="admin-feedback" role="status">בחרו לפחות ערך אחד בכל ציר שהפעלתם.</p>}
    </AdminForm>
  </section>;
}
