// Light and dark: "Automatic" (the default) follows the system's setting and
// changes with it, "Light" and "Dark" stay. Chosen per device
// (Settings → General → Appearance). THEME_SCRIPT runs in <head> of every
// page, so the right colours are there before the first paint.
export type ThemeChoice = "system" | "light" | "dark";
export const THEME_KEY = "flowplan-theme";
const SYSTEM_DARK = "(prefers-color-scheme: dark)";

// A booking page shown on another website (#1657, modules/appointments/embed.ts)
// takes the colours its address asks for; THEME_SCRIPT has the same rule.
const EMBEDDED = /[?&]theme=(light|dark)(?:&|$)/;
export function themeChoice(): ThemeChoice {
  const asked = typeof location !== "undefined" && location.pathname.startsWith("/book/") ? EMBEDDED.exec(location.search)?.[1] : null;
  if (asked === "light" || asked === "dark") return asked;
  try {
    const value = localStorage.getItem(THEME_KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}

export const systemDark = () => typeof globalThis.matchMedia === "function" && matchMedia(SYSTEM_DARK).matches;
export const isDark = (choice: ThemeChoice) => choice === "dark" || (choice === "system" && systemDark());

// The browser's and the installed app's bars (theme-color, #691): the
// page's background in the colours shown, not the device's scheme. The
// media pair of app/layout.tsx stays the default without scripts; one
// theme-color without media ahead of it wins (the first one that matches
// applies). Its colour is the body's background (--bg, also a workspace's
// look), before the body is there the default backgrounds of globals.css.
export const THEME_COLORS = { light: "#ffffff", dark: "#202020" } as const;
const THEME_COLOR_META = "data-theme-color";
// After a change of data-theme or of the workspace's look; the same steps
// as t() in THEME_SCRIPT.
export function syncThemeColor() {
  if (typeof document === "undefined" || !document.head) return;
  let meta = document.head.querySelector<HTMLMetaElement>(`meta[${THEME_COLOR_META}]`);
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    meta.setAttribute(THEME_COLOR_META, "");
    document.head.prepend(meta);
  }
  const bg = document.body ? getComputedStyle(document.body).backgroundColor : "";
  meta.content =
    bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent"
      ? bg
      : THEME_COLORS[document.documentElement.dataset.theme === "dark" ? "dark" : "light"];
}

// Sets the page's colours; returns whether they are dark.
export function applyTheme(choice: ThemeChoice = themeChoice()) {
  const dark = isDark(choice);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  syncThemeColor();
  return dark;
}

export function setThemeChoice(choice: ThemeChoice) {
  try {
    if (choice === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {}
  return applyTheme(choice);
}

// Follows the system while "Automatic" is chosen, and other tabs' choices.
export function watchTheme(onChange: (dark: boolean, choice: ThemeChoice) => void) {
  const media = typeof globalThis.matchMedia === "function" ? matchMedia(SYSTEM_DARK) : null;
  const update = () => {
    const choice = themeChoice();
    onChange(applyTheme(choice), choice);
  };
  const system = () => {
    if (themeChoice() === "system") update();
  };
  const storage = (event: StorageEvent) => {
    if (event.key === THEME_KEY || event.key === null) update();
  };
  media?.addEventListener("change", system);
  window.addEventListener("storage", storage);
  return () => {
    media?.removeEventListener("change", system);
    window.removeEventListener("storage", storage);
  };
}

// A constant inside the script below; "<" escaped, so it never ends the tag.
const literal = (value: string) => JSON.stringify(value).replace(/</g, "\\u003c");

// Before the first paint (app/layout.tsx); the same rule as isDark(). It
// also follows later changes of the device and of other tabs, so pages
// without the app (sign-in, shared pages, forms) change along. t() sets the
// theme-color like syncThemeColor(), once more when the page has been read
// (the body and a workspace's look are there then).
export const THEME_SCRIPT = `(function(){var D=document;function t(){try{var m=D.head.querySelector(${literal(`meta[${THEME_COLOR_META}]`)});if(!m){m=D.createElement("meta");m.name="theme-color";m.setAttribute(${literal(THEME_COLOR_META)},"");D.head.prepend(m)}var b=D.body?getComputedStyle(D.body).backgroundColor:"";m.content=b&&b!=="rgba(0, 0, 0, 0)"&&b!=="transparent"?b:D.documentElement.dataset.theme==="dark"?${literal(THEME_COLORS.dark)}:${literal(THEME_COLORS.light)}}catch(e){}}function a(){try{var c=location.pathname.indexOf("/book/")===0&&(${EMBEDDED}.exec(location.search)||[])[1];if(!c)try{c=localStorage.getItem(${literal(THEME_KEY)})}catch(e){}var d=c==="dark"||(c!=="light"&&window.matchMedia&&matchMedia(${literal(SYSTEM_DARK)}).matches);D.documentElement.dataset.theme=d?"dark":"light"}catch(e){}t()}a();try{D.addEventListener("DOMContentLoaded",t);matchMedia(${literal(SYSTEM_DARK)}).addEventListener("change",a);addEventListener("storage",a)}catch(e){}})()`;
