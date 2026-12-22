// A theme's tokens as CSS (docs/specs/themes.md). A module of its own
// without zod and the built-in themes, so the app's bundle carries only
// this; validation and the format stay in lib/ui-theme.ts.
import { DEFAULT_FONTS, FONT_SLOTS, SYSTEM_FONT, bundledFont, bundledFontFaces, customFontId, fontStack, type FontSlot } from "./theme-fonts";
import { TOUCH_PHONE_MEDIA } from "./phone-media";
import { derivePalette, hexToOklch, logoColors, oklchToHex, parseHex, readableOn, toHex, type Mode, type Surfaces } from "./workspace-theme";
import type { ModeColors, ThemeFile, ThemeTokens } from "./ui-theme";

// ---- To CSS ----

// The type scale around the base size (Flowplan's own: 11 12 13 14 16 20).
export function typeScale(base: number) {
  return { xs: base - 3, sm: base - 2, md: base - 1, base, lg: base + 2, xl: base + 6 };
}
const px = (n: number) => `${Math.round(n)}px`;

// The variables of one mode's colours, with the accent's palette derived
// readable on these surfaces.
export function colorVariables(c: ModeColors, mode: Mode) {
  const hover = c.hover ?? oklchToHex({ ...hexToOklch(c.sidebar), l: hexToOklch(c.sidebar).l + (mode === "light" ? -0.04 : 0.05) });
  const surfaces: Surfaces = { bg: c.bg, surface: c.surface, sidebar: c.sidebar, hover, border: c.border };
  const p = derivePalette(c.accent, mode, surfaces, { keep: true });
  const avatar = readableOn(c.accent);
  const logo = logoColors(c.accent);
  const mix = (a: string, b: string) => {
    const [x, y] = [parseHex(a), parseHex(b)];
    return toHex([(x[0] + y[0]) / 2, (x[1] + y[1]) / 2, (x[2] + y[2]) / 2]);
  };
  return {
    vars: {
      "--bg": c.bg,
      "--surface": c.surface,
      "--sidebar": c.sidebar,
      "--hover": hover,
      "--border": c.border,
      "--text": c.text,
      "--secondary": c.secondary,
      "--muted": c.muted,
      "--row-stripe": mix(c.bg, c.surface),
      "--blue": p.blue,
      "--blue-light": p.blueLight,
      "--accent-strong": p.accentStrong,
      "--on-accent": p.onAccent,
      "--focus-border": p.focusBorder,
      "--focus-ring": p.focusRing,
      "--cell-selection": p.cellSelection,
      "--primary-hover": p.accentStrong,
      "--accent": p.blue,
      "--accent-soft": p.blueLight,
      "--accent-ink": p.onAccent,
      "--accent-hover": p.accentStrong,
      "--avatar-bg": avatar.bg,
      "--avatar-ink": avatar.ink,
      "--logo-from": logo.from,
      "--logo-to": logo.to,
      "--logo-ink": logo.ink,
      "--logo-glow": `${logo.from}59`,
    } as Record<string, string>,
    adjusted: p.adjusted,
    accent: p.blue,
  };
}

// The mode-independent variables: typefaces, type scale, density, corners,
// spacing.
export function shapeVariables(tokens: ThemeTokens, fonts: { id: string; category?: "sans" | "serif" | "mono" }[] = []) {
  const vars: Record<string, string> = {};
  for (const slot of FONT_SLOTS) {
    const ref = tokens.fonts?.[slot];
    if (!ref || ref === DEFAULT_FONTS[slot]) continue;
    const custom = customFontId(ref);
    const font = custom ? fonts.find((f) => f.id === custom) : undefined;
    if (custom && !font) continue;
    const stack = fontStack(slot as FontSlot, ref, font);
    if (stack) vars[slot === "ui" ? "--font-ui" : slot === "display" ? "--font-display" : "--font-mono"] = stack;
    // A sans display face (Clear, Atelier) is set bold where Flowplan's
    // serif speaks at its regular weight (the home greeting, entrances).
    if (stack && slot === "display" && ref !== SYSTEM_FONT && (custom ? font?.category : bundledFont(ref)?.category) === "sans") vars["--font-display-weight"] = "700";
  }
  if (vars["--font-display"]) vars["--font-page-serif"] = "var(--font-display)";
  if (vars["--font-ui"]) vars["font-feature-settings"] = "normal";
  const type = tokens.type ?? {};
  if (type.base) {
    const s = typeScale(type.base);
    Object.assign(vars, { "--text-xs": px(s.xs), "--text-sm": px(s.sm), "--text-md": px(s.md), "--text-base": px(s.base), "--text-lg": px(s.lg), "--text-xl": px(s.xl), "--body-text-size": "var(--text-base)" });
  }
  if (type.sidebar) vars["--sidebar-text-size"] = px(type.sidebar);
  if (type.section) vars["--section-title-size"] = px(type.section);
  if (type.doc) vars["--doc-text-size"] = px(type.doc);
  if (type.docLeading) vars["--doc-leading"] = String(type.docLeading);
  if (type.title) Object.assign(vars, { "--page-title-base": px(type.title), "--page-title-narrow": px(type.title * 0.82) });
  if (type.titleWeight) vars["--page-title-weight"] = String(type.titleWeight);
  if (type.titleTracking !== undefined) vars["--page-title-tracking"] = `${type.titleTracking}em`;
  const d = tokens.density ?? {};
  if (d.sidebarRow) vars["--sidebar-row"] = px(d.sidebarRow);
  if (d.control) Object.assign(vars, { "--control-sm": px(d.control - 4), "--control-md": px(d.control), "--control-lg": px(d.control + 4) });
  if (tokens.spacing && tokens.spacing !== 1) for (let n = 1; n <= 8; n++) vars[`--space-${n}`] = px(4 * n * tokens.spacing);
  return vars;
}
// Corners: only where the person left "Ecken" at its default
// (html:not([data-corners])), so their own choice stays on top.
export function radiusVariables(tokens: ThemeTokens) {
  const r = tokens.radius ?? {};
  const vars: Record<string, string> = {};
  if (r.control !== undefined) Object.assign(vars, { "--radius-xs": px(Math.max(0, r.control - 2)), "--radius-sm": px(r.control) });
  if (r.panel !== undefined) vars["--radius-lg"] = px(r.panel);
  if (r.control !== undefined || r.panel !== undefined) {
    const sm = r.control ?? 6;
    const lg = r.panel ?? 12;
    vars["--radius-md"] = px((sm + lg) / 2);
  }
  return vars;
}

// Only characters that are safe in a declaration (the values are validated
// already; this keeps the style element inert regardless).
const cssSafe = (value: string) => value.replace(/[^\w\s#"(),.:%/+-]/g, "");
export const declarations = (vars: Record<string, string>) =>
  Object.entries(vars)
    .map(([k, v]) => `${cssSafe(k)}:${cssSafe(v)}`)
    .join(";");

// The whole style sheet of a theme: the light variables on the root (more
// specific than app/globals.css), the dark ones with data-theme="dark", the
// corners unless the person chose their own, print in Flowplan's print
// colours, phones kept at their minimum
// sizes (#639), and the bundled faces it uses. Empty for "Flowplan".
export function uiThemeCss(theme: ThemeFile | null | undefined, fonts: { id: string; category?: "sans" | "serif" | "mono" }[] = [], scope = "html:root") {
  if (!theme) return "";
  const t = theme.tokens;
  const light = colorVariables(t.colors.light, "light").vars;
  const dark = colorVariables(t.colors.dark, "dark").vars;
  const shape = shapeVariables(t, fonts);
  // Colours for the screen only: these rules are more specific than the
  // print palette of app/globals.css, so a page printed from the dark
  // theme would come out as light text on white paper.
  const parts = [`@media screen{${scope}{${declarations(light)}}${scope}[data-theme="dark"]{${declarations(dark)}}}`];
  if (Object.keys(shape).length) parts.push(`${scope}{${declarations(shape)}}`);
  const radius = radiusVariables(t);
  if (Object.keys(radius).length) parts.push(`${scope}:not([data-corners]){${declarations(radius)}}`);
  if (t.type?.base) {
    const s = typeScale(t.type.base);
    parts.push(`@media ${TOUCH_PHONE_MEDIA}{${scope}{--text-xs:${px(Math.max(14, s.xs))};--text-sm:${px(Math.max(14, s.sm))};--text-md:${px(Math.max(15, s.md))};--text-base:${px(Math.max(15, s.base))}}}`);
  }
  for (const slot of FONT_SLOTS) {
    const ref = t.fonts?.[slot];
    if (!ref || customFontId(ref)) continue;
    const faces = bundledFontFaces(ref);
    if (faces) parts.push(faces);
  }
  return parts.join("\n");
}
// The page's background in both modes: what the desktop and mobile apps
// may paint before the page loads (bootstrap `uiTheme.background`).
export const themeBackground = (theme: ThemeFile | null | undefined) => (theme ? { light: theme.tokens.colors.light.bg, dark: theme.tokens.colors.dark.bg } : null);
