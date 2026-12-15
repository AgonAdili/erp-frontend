/** Media queries as React state, for screens whose phone / tablet layout is a different structure, not only different
 * CSS (a table that becomes a list of days). Pure styling stays in CSS. */
import { useSyncExternalStore } from "react";

/** Phones: the bottom nav replaces the sidebar (branding_rules/04). */
export const PHONE = "(max-width: 640px)";
/** Tablets and narrow windows: wide entry tables become touch lists. Large touch tablets in landscape count too. */
export const TOUCH_LAYOUT = "(max-width: 1100px), (pointer: coarse) and (max-width: 1366px)";

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = typeof window.matchMedia === "function" ? window.matchMedia(query) : null;
      mq?.addEventListener("change", onChange);
      return () => mq?.removeEventListener("change", onChange);
    },
    () => (typeof window.matchMedia === "function" ? window.matchMedia(query).matches : false),
    () => false,
  );
}

/** Keeps html.touch-page in step with TOUCH_LAYOUT for the whole document, sign-in included: touch sizes for controls,
 * also in dialogs, drawers and menus drawn outside the page (styles/app.css, "phones and tablets, the whole app"). */
export function watchTouchLayout(root: HTMLElement = document.documentElement): () => void {
  if (typeof window.matchMedia !== "function") return () => {};
  const mq = window.matchMedia(TOUCH_LAYOUT);
  const apply = () => root.classList.toggle("touch-page", mq.matches);
  apply();
  mq.addEventListener("change", apply);
  return () => mq.removeEventListener("change", apply);
}
