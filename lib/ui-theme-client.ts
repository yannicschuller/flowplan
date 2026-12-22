import { useSyncExternalStore } from "react";
import { SWITCH_ATTRIBUTES, SWITCH_DEFAULTS, switchAttributes, switchesOf, type ThemeSwitches } from "./ui-theme-switches";

// The active theme's layout switches (lib/ui-theme.ts) in the browser: set
// from the bootstrap (components/workspace-app.tsx) and by the theme
// settings when a theme is applied. Mirrored as data attributes on <html>,
// so menus and dialogs outside the app's root follow; the server renders
// the same attributes on the app's root, so the first paint has them.
// The page background of both modes goes on <html> too
// (data-theme-bg-light / -dark): what the desktop and mobile apps may read
// for their start screen.
const listeners = new Set<() => void>();
let current: ThemeSwitches = SWITCH_DEFAULTS;
let known = false;
export const uiSwitches = () => current;
function applyToDocument(switches: ThemeSwitches, background?: { light: string; dark: string } | null) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const attributes = switchAttributes(switches);
  for (const name of SWITCH_ATTRIBUTES) {
    if (name in attributes) root.setAttribute(name, attributes[name]);
    else root.removeAttribute(name);
  }
  if (background === undefined) return;
  if (background) {
    root.dataset.themeBgLight = background.light;
    root.dataset.themeBgDark = background.dark;
  } else {
    delete root.dataset.themeBgLight;
    delete root.dataset.themeBgDark;
  }
}
export function setUiSwitchesLocal(raw: Partial<ThemeSwitches> | null | undefined, background?: { light: string; dark: string } | null) {
  const next = switchesOf(raw);
  const changed = known ? JSON.stringify(next) !== JSON.stringify(current) : true;
  known = true;
  current = next;
  applyToDocument(next, background);
  if (changed) listeners.forEach((listener) => listener());
}
// Leaving the workspace app: nothing of the theme stays on <html>.
export function clearUiSwitches() {
  known = false;
  current = SWITCH_DEFAULTS;
  applyToDocument(SWITCH_DEFAULTS, null);
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
/** The switches; `fallback` (the bootstrap's) until the browser's copy is
 *  set, so the server's render and hydration agree. */
const bases = new Map<string, ThemeSwitches>();
function baseOf(fallback?: Partial<ThemeSwitches> | null) {
  const key = JSON.stringify(fallback ?? {});
  let base = bases.get(key);
  if (!base) bases.set(key, (base = switchesOf(fallback)));
  return base;
}
export function useUiSwitches(fallback?: Partial<ThemeSwitches> | null): ThemeSwitches {
  const base = baseOf(fallback);
  return useSyncExternalStore(
    subscribe,
    () => (known ? current : base),
    () => base,
  );
}
