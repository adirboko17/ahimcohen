"use client";

import { useEffect, useRef, useState } from "react";
import { IconCheck } from "./icons";

const storageKey = "ahim-accessibility";
const options = [
  { id: "links", label: "הדגשת קישורים", description: "הוספת קו תחתון לקישורים", icon: "M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2m2 6a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2" },
  { id: "focus", label: "מיקוד מקלדת", description: "הבלטת מסגרת המיקוד", icon: "M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3m0 8v3a2 2 0 0 1-2 2h-3m-8 0H5a2 2 0 0 1-2-2v-3m9-7v6m-3-3h6" },
] as const;
type Option = typeof options[number]["id"];

function AccessibilityIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <circle cx="14" cy="5" r="2.4" fill="currentColor" />
      <path d="M5 10c6 3 12 3 18 0M14 12v6m0-1-4.5 8m4.5-8 4.5 8" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function AccessibilityTools() {
  const panel = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<Option[]>([]);

  useEffect(() => {
    let initial: Option[] = [];
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      if (Array.isArray(saved)) initial = options.map(({ id }) => id).filter(id => saved.includes(id));
    } catch { /* The controls also work with browser storage disabled. */ }
    document.documentElement.dataset.accessibility = initial.join(" ");
    setSelected(initial);
    return () => { delete document.documentElement.dataset.accessibility; };
  }, []);

  function apply(next: Option[]) {
    setSelected(next);
    document.documentElement.dataset.accessibility = next.join(" ");
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Session-only setting. */ }
  }

  return (
    <>
      <button type="button" className="access-launch" aria-label="פתיחת תפריט נגישות"
        aria-haspopup="dialog" aria-controls="access-tools" onClick={() => panel.current?.showModal()}>
        <AccessibilityIcon />
      </button>
      <dialog id="access-tools" ref={panel} className="access-dialog" aria-labelledby="access-heading" dir="rtl">
        <header className="access-dialog-header">
          <span className="access-dialog-symbol"><AccessibilityIcon /></span>
          <h2 id="access-heading">תפריט נגישות</h2>
          <button type="button" className="access-close" aria-label="סגירת תפריט נגישות" onClick={() => panel.current?.close()}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        <div className="access-dialog-body">
          <div className="access-options">
            {options.map(({ id, label, description, icon }) => {
              const active = selected.includes(id);
              return (
                <button key={id} type="button" className="access-option" aria-pressed={active}
                  aria-labelledby={`access-${id}-label`} aria-describedby={`access-${id}-description`}
                  onClick={() => apply(active ? selected.filter(option => option !== id) : [...selected, id])}>
                  <svg width="23" height="23" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d={icon} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span id={`access-${id}-label`}>{label}</span>
                  <span id={`access-${id}-description`} className="access-option-description">{description}</span>
                  {active && <span className="access-option-check" aria-hidden="true"><IconCheck size={13} /></span>}
                </button>
              );
            })}
          </div>
          <p className="access-zoom">להגדלת התצוגה במחשב, החזיקו <kbd>Ctrl</kbd> (או <kbd>⌘</kbd> במק) ולחצו על מקש הפלוס.</p>
        </div>
        <footer className="access-dialog-footer">
          <button type="button" className="access-reset" onClick={() => apply([])}>איפוס הגדרות</button>
          <a href="/info/accessibility">הצהרת נגישות ופרטי קשר</a>
        </footer>
      </dialog>
    </>
  );
}
