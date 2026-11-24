// Applying the account theme to the document.
//
// The themes are CSS custom properties on `<html data-theme="...">` — see
// `globals.css`. Nothing else has to know about them: set the attribute and
// the palette follows.
//
// This module touches `document`, but only inside `applyTheme`, never at
// import time. It is therefore safe for a server component to import the
// constants below.

import { THEME_IDS } from "./hairstyle-options";

/**
 * Where the paint-time copy of the theme is cached.
 *
 * The database is the source of truth, but a `useEffect` runs *after* the
 * first paint — so a saved theme would arrive a frame late and every page
 * would flash the default palette on the way in. The layout's inline script
 * reads this key before the browser paints; the session effect then rewrites
 * it once the account's real theme is known.
 */
export const THEME_STORAGE_KEY = "hairstyle-theme";

/**
 * Set the theme on the document.
 *
 * "default" removes the attribute rather than setting it, because
 * `--primary` and the rest only exist inside the `[data-theme=…]` blocks —
 * leaving the attribute off is what lets the built-in palette apply.
 *
 * An unknown theme is ignored rather than applied: any string the server did
 * not recognise would silently render the default anyway, and applying it
 * would also cache a value nobody meant to choose.
 */
export function applyTheme(theme) {
  if (typeof document === "undefined") return;

  const isKnown = typeof theme === "string" && THEME_IDS.includes(theme);
  const root = document.documentElement;

  if (!isKnown || theme === "default") {
    root.removeAttribute("data-theme");
  } else {
    root.setAttribute("data-theme", theme);
  }

  // The cache is best-effort: Safari in private mode throws on setItem, and
  // a theme that fails to cache is still a theme that applies.
  try {
    if (isKnown && theme !== "default") {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } else {
      window.localStorage.removeItem(THEME_STORAGE_KEY);
    }
  } catch {
    /* storage unavailable — the attribute is what matters */
  }
}
