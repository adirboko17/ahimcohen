"use client";

import { useState } from "react";
import { catalogColorNames, colorMappingKey, swatchColor } from "@/lib/colors";
import { uniqueSizes } from "@/lib/sizes";
import { IconSearch } from "@/components/icons";
import { InvalidVariations, normalizeColor, normalizeSize } from "@/lib/admin/product-variations";

const sizePresets = ["XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL"];

function sameColor(left: string, right: string) {
  return colorMappingKey(left) === colorMappingKey(right);
}

export function ProductVariationsPicker({
  sizesOn, colorsOn, sizes, colors, onSizesOn, onColorsOn, onSizes, onColors,
}: {
  sizesOn: boolean;
  colorsOn: boolean;
  sizes: string[];
  colors: string[];
  onSizesOn: (on: boolean) => void;
  onColorsOn: (on: boolean) => void;
  onSizes: (sizes: string[]) => void;
  onColors: (colors: string[]) => void;
}) {
  const [sizeDraft, setSizeDraft] = useState("");
  const [colorDraft, setColorDraft] = useState("");
  const [colorQuery, setColorQuery] = useState("");
  const [sizeNote, setSizeNote] = useState("");
  const [colorNote, setColorNote] = useState("");
  const query = colorQuery.trim();
  const shownColors = catalogColorNames.filter((name) => !query || name.includes(query));
  const combinations = sizes.length * colors.length;

  function addSize() {
    let label: string;
    try { label = normalizeSize(sizeDraft); }
    catch (error) {
      setSizeNote(error instanceof InvalidVariations ? error.message : "בדקו את שם המידה.");
      return;
    }
    const next = uniqueSizes([...sizes, label]);
    if (next.length === sizes.length) setSizeNote("המידה כבר ברשימה.");
    else { onSizes(next); setSizeNote(""); setSizeDraft(""); }
  }

  function addColor() {
    let label: string;
    try { label = normalizeColor(colorDraft); }
    catch (error) {
      setColorNote(error instanceof InvalidVariations ? error.message : "בדקו את שם הצבע.");
      return;
    }
    if (colors.some((color) => sameColor(color, label))) setColorNote("הצבע כבר ברשימה.");
    else { onColors([...colors, label]); setColorNote(""); setColorDraft(""); }
  }

  function toggleColor(name: string) {
    onColors(colors.some((color) => sameColor(color, name)) ? colors.filter((color) => !sameColor(color, name)) : [...colors, name]);
    setColorNote("");
  }

  return <section className="np-card np-variants" aria-labelledby="np-variants-title">
    <header className="np-card-heading"><h2 id="np-variants-title">וריאציות</h2></header>
    <p className="np-hint">אפשר להוסיף מידות, צבעים, או את שניהם. בלי בחירה המוצר יפורסם כפריט אחד, והמחיר שלמטה חל על כל הווריאציות.</p>
    <div className="np-pair">
      <button type="button" className="np-axis" aria-pressed={sizesOn} aria-expanded={sizesOn} onClick={() => onSizesOn(!sizesOn)}>
        <strong>מידות</strong>
        <small>{sizesOn ? (sizes.length ? `${sizes.length} נבחרו` : "בחרו מידות") : "לא בשימוש"}</small>
      </button>
      <button type="button" className="np-axis" aria-pressed={colorsOn} aria-expanded={colorsOn} onClick={() => onColorsOn(!colorsOn)}>
        <strong>צבעים</strong>
        <small>{colorsOn ? (colors.length ? `${colors.length} נבחרו` : "בחרו צבעים") : "לא בשימוש"}</small>
      </button>
    </div>
    {sizesOn && <div className="np-variant-block">
      <h3>מידות</h3>
      <div className="np-choices">
        {sizePresets.map((size) => <button type="button" key={size} className="np-choice" aria-pressed={sizes.includes(size)}
          onClick={() => { onSizes(sizes.includes(size) ? sizes.filter((item) => item !== size) : uniqueSizes([...sizes, size])); setSizeNote(""); }}>{size}</button>)}
      </div>
      <div className="np-add-line">
        <input value={sizeDraft} maxLength={40} placeholder="מידה נוספת, למשל 42" aria-label="מידה נוספת"
          onChange={(event) => { setSizeDraft(event.target.value); setSizeNote(""); }}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addSize(); } }} />
        <button type="button" className="btn btn-line" onClick={addSize}>הוספה</button>
      </div>
      {sizeNote && <p className="np-note" role="status">{sizeNote}</p>}
      {sizes.length > 0 && <ul className="np-chips">
        {sizes.map((size) => <li key={size}><span>{size}</span>
          <button type="button" aria-label={`הסרת מידה ${size}`} onClick={() => onSizes(sizes.filter((item) => item !== size))}>×</button>
        </li>)}
      </ul>}
      {!sizes.length && <p className="np-hint">בחרו מידה מהרשימה או הקלידו מידה משלכם.</p>}
    </div>}
    {colorsOn && <div className="np-variant-block">
      <h3>צבעים</h3>
      <div className="np-search">
        <IconSearch />
        <input value={colorQuery} placeholder="חיפוש צבע" aria-label="חיפוש צבע" onChange={(event) => setColorQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
      </div>
      <div className="np-choices np-color-choices">
        {shownColors.map((name) => <button type="button" key={name} className="np-choice" aria-pressed={colors.some((color) => sameColor(color, name))} onClick={() => toggleColor(name)}>
          <span className="np-swatch" style={{ background: swatchColor(name) }} />{name}
        </button>)}
      </div>
      {query && !shownColors.length && <p className="np-hint">אין צבע תואם ברשימה. אפשר להוסיף אותו בשם חופשי.</p>}
      <div className="np-add-line">
        <input value={colorDraft} maxLength={40} placeholder="צבע נוסף, למשל ירוק זית" aria-label="צבע נוסף"
          onChange={(event) => { setColorDraft(event.target.value); setColorNote(""); }}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addColor(); } }} />
        <button type="button" className="btn btn-line" onClick={addColor}>הוספה</button>
      </div>
      {colorNote && <p className="np-note" role="status">{colorNote}</p>}
      {colors.length > 0 && <ul className="np-chips">
        {colors.map((color) => <li key={color}>
          <span className="np-swatch" style={{ background: swatchColor(color) }} />
          <span>{color}</span>
          <button type="button" aria-label={`הסרת צבע ${color}`} onClick={() => onColors(colors.filter((item) => !sameColor(item, color)))}>×</button>
        </li>)}
      </ul>}
      {!colors.length && <p className="np-hint">בחרו צבע מהרשימה או הקלידו צבע משלכם.</p>}
    </div>}
    {sizesOn && colorsOn && combinations > 0 && <p className="np-summary">{combinations === 1 ? "וריאציה אחת תפורסם" : `${combinations} וריאציות יפורסמו`} · {colors.length === 1 ? "צבע אחד" : `${colors.length} צבעים`} × {sizes.length === 1 ? "מידה אחת" : `${sizes.length} מידות`}.</p>}
    {sizesOn && !colorsOn && sizes.length > 0 && <p className="np-summary">{sizes.length === 1 ? "מידה אחת תפורסם באותו מחיר." : `${sizes.length} מידות יפורסמו באותו מחיר.`}</p>}
    {colorsOn && !sizesOn && colors.length > 0 && <p className="np-summary">{colors.length === 1 ? "צבע אחד יפורסם באותו מחיר." : `${colors.length} צבעים יפורסמו באותו מחיר.`}</p>}
    {sizesOn && sizes.map((size) => <input key={size} type="hidden" name="size" value={size} />)}
    {colorsOn && colors.map((color) => <input key={color} type="hidden" name="color" value={color} />)}
  </section>;
}
