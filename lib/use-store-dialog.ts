"use client";

import { useLayoutEffect } from "react";

/** Keep the custom animated panels modal while preserving their existing exit animations. */
export function useStoreDialog(selector: string | null) {
  useLayoutEffect(() => {
    if (!selector) return;
    const panel = document.querySelector<HTMLElement>(selector);
    const background = document.getElementById("store-background");
    if (!panel || !background) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const stops = () => Array.from(panel.querySelectorAll<HTMLElement>(
      'a[href],button,input,select,textarea,[tabindex]'
    )).filter(el => el.tabIndex >= 0 && !el.matches(":disabled") && !el.closest("[inert]") && el.getClientRects().length && getComputedStyle(el).visibility !== "hidden");
    (panel.querySelector<HTMLElement>('input[name="q"]') ?? stops()[0] ?? panel).focus({ preventScroll: true });
    background.inert = true;
    const tab = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || document.querySelector("dialog:modal")) return;
      const items = stops();
      const first = items[0] ?? panel;
      const last = items.at(-1) ?? panel;
      if (!panel.contains(document.activeElement) || document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener("keydown", tab);
    return () => {
      document.removeEventListener("keydown", tab);
      background.inert = false;
      if (opener?.isConnected && !opener.closest("[inert]")) opener.focus({ preventScroll: true });
    };
  }, [selector]);
}
