// A theme's tokens as CSS (docs/specs/themes.md). A module of its own
// without zod and the built-in themes, so the app's bundle carries only
// this; validation and the format stay in modules/appearance/ui-theme.ts.
import { DEFAULT_FONTS, FONT_SLOTS, SYSTEM_FONT, bundledFont, bundledFontFaces, customFontId, fontStack } from "./theme-fonts";
import { TOUCH_PHONE_MEDIA } from "@/modules/ui/phone-media";
import { derivePalette, hexToOklch, logoColors, oklchToHex, parseHex, readableOn, toHex, type Mode, type Surfaces } from "./workspace-theme";
import type { BootThemeFile as ThemeFile } from "@/modules/shared/boot-theme";

type ThemeTokens = ThemeFile["tokens"];
type ModeColors = ThemeTokens["colors"][Mode];

// ---- To CSS ----

// The type scale around the base size (K-Note's own: 12 12 14 16 18 20),
// never below 12 px.
export function typeScale(base: number) {
  const small = Math.max(12, base - 4);
  return { xs: small, sm: small, md: Math.max(12, base - 2), base, lg: base + 2, xl: base + 4 };
}
// Its steps and K-Note's steps between them (app/globals.css): the scale
// that grows on phones, and the one that stays (--text-fixed-*).
function scaleVariables(base: number) {
  const s = typeScale(base);
  const steps = { "2xs": s.xs, xs: s.xs, "xs-plus": s.xs, sm: s.sm, "sm-plus": s.md, md: s.md, "md-plus": s.md, base: s.base, lg: s.lg };
  const vars: Record<string, string> = {};
  for (const [step, size] of Object.entries(steps)) vars[`--text-${step}`] = px(size);
  vars["--text-xl"] = px(s.xl);
  for (const step of ["2xs", "xs", "xs-plus", "sm"]) vars[`--text-fixed-${step}`] = px(s.xs);
  for (const step of ["sm-plus", "md"]) vars[`--text-fixed-${step}`] = px(s.md);
  return { ...vars, "--text-fixed-base": px(s.base), "--text-fixed-lg": px(s.lg), "--text-menu-row": "var(--text-base)", "--body-text-size": "var(--text-base)" };
}
const px = (n: number) => `${Math.round(n)}px`;

// The variables of one mode's colours, with the accent's palette derived
// readable on these surfaces.
export function colorVariables(c: ModeColors, mode: Mode) {
  const hover = c.hover ?? oklchToHex({ ...hexToOklch(c.sidebar), l: hexToOklch(c.sidebar).l + (mode === "light" ? -0.04 : 0.05) });
  const surfaces: Surfaces = { bg: c.bg, surface: c.surface, sidebar: c.sidebar, hover, border: c.border };
  const p = derivePalette(c.accent, mode, undefined, surfaces);
  const avatar = readableOn(c.accent);
  const logo = logoColors(c.accent);
  const mix = (a: string, b: string) => {
    const [x, y] = [parseHex(a), parseHex(b)];
    return toHex([(x[0] + y[0]) / 2, (x[1] + y[1]) / 2, (x[2] + y[2]) / 2]);
  };
  const vars = {
    "--bg": c.bg,
    "--surface": c.surface,
    "--sidebar": c.sidebar,
    "--hover": hover,
    "--border": c.border,
    "--text": c.text,
    "--secondary": c.secondary,
    "--muted": c.muted,
    // K-Note's names for the same surfaces: the sidebar's rows and menus.
    "--sidebar-list-text": c.secondary,
    "--sidebar-list-icon": c.muted,
    "--sidebar-list-hover": hover,
    "--sidebar-list-active": "color-mix(in srgb, var(--text) 8%, var(--sidebar))",
    "--popover-bg": mode === "light" ? c.bg : c.surface,
    "--row-stripe": mix(c.bg, c.surface),
    "--blue": p.blue,
    "--blue-light": p.blueLight,
    "--accent-strong": p.accentStrong,
    "--on-accent": p.onAccent,
    "--focus-border": p.focusBorder,
    "--focus-ring": p.focusRing,
    "--cell-selection": p.cellSelection,
    "--cell-selection-strong": `${p.blue}${mode === "light" ? "33" : "52"}`,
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
  };
  return { vars, adjusted: p.adjusted, accent: p.blue };
}

// The mode-independent variables: typefaces, type scale, density, corners,
// spacing.
type UploadedFont = { id: string; category?: "sans" | "serif" | "mono" };
export function tokenVariables(tokens: ThemeTokens, fonts: UploadedFont[] = []) {
  const vars: Record<string, string> = {};
  for (const slot of FONT_SLOTS) {
    const ref = tokens.fonts?.[slot];
    if (!ref || ref === DEFAULT_FONTS[slot]) continue;
    const custom = customFontId(ref);
    const font = custom ? fonts.find((f) => f.id === custom) : undefined;
    if (custom && !font) continue;
    const stack = fontStack(slot, ref, font);
    if (stack) vars[slot === "ui" ? "--font-ui" : slot === "display" ? "--font-display" : "--font-mono"] = stack;
    // A sans display face (Clear, Atelier) is set bold where K-Note's
    // serif speaks at its regular weight (the home greeting, entrances).
    if (stack && slot === "display" && ref !== SYSTEM_FONT && (custom ? font?.category : bundledFont(ref)?.category) === "sans") vars["--font-display-weight"] = "700";
  }
  if (vars["--font-display"]) vars["--font-page-serif"] = "var(--font-display)";
  if (vars["--font-ui"]) vars["font-feature-settings"] = "normal";
  const type = tokens.type ?? {};
  if (type.base) Object.assign(vars, scaleVariables(type.base));
  if (type.sidebar) vars["--sidebar-text-size"] = px(type.sidebar);
  // K-Note sets the titles of settings groups one step below its other
  // section titles.
  if (type.section) Object.assign(vars, { "--text-section-title": px(type.section), "--section-title-size": px(type.section - 2) });
  if (type.doc) vars["--doc-text-size"] = px(type.doc);
  if (type.docLeading) vars["--doc-leading"] = String(type.docLeading);
  if (type.title) Object.assign(vars, { "--page-title-base": px(type.title), "--page-title-narrow": px(type.title * 0.8) });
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
  // K-Note's own steps: 4 6 7 for controls, 8 10 12 for panels.
  if (r.control !== undefined) Object.assign(vars, { "--radius-xs": px(Math.max(0, r.control - 3)), "--radius-sm": px(Math.max(0, r.control - 1)), "--radius-control": px(r.control) });
  if (r.panel !== undefined) Object.assign(vars, { "--radius-md": px(Math.max(0, r.panel - 2)), "--radius": px(r.panel), "--radius-lg": px(r.panel ? r.panel + 2 : 0) });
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
// corners unless the person chose their own, print in K-Note's print
// colours, phones kept at their minimum
// sizes (#639), and the bundled faces it uses. Empty for "K-Note".
export function uiThemeCss(theme: Pick<ThemeFile, "tokens"> | null | undefined, fonts: UploadedFont[] = [], scope = "html:root") {
  if (!theme) return "";
  const t = theme.tokens;
  const light = colorVariables(t.colors.light, "light").vars;
  const dark = colorVariables(t.colors.dark, "dark").vars;
  const fixed = tokenVariables(t, fonts);
  // Colours for the screen only: these rules are more specific than the
  // print palette of app/globals.css, so a page printed from the dark
  // theme would come out as light text on white paper.
  const parts = [`@media screen{${scope}{${declarations(light)}}${scope}[data-theme="dark"]{${declarations(dark)}}}`];
  if (Object.keys(fixed).length) parts.push(`${scope}{${declarations(fixed)}}`);
  const radius = radiusVariables(t);
  if (Object.keys(radius).length) parts.push(`${scope}:not([data-corners]){${declarations(radius)}}`);
  // As app/globals.css on phones: labels from 14 px, text and fields from 16.
  const phone: Record<string, string> = {};
  if (t.type?.base) {
    const s = typeScale(t.type.base);
    for (const step of ["xs", "xs-plus", "sm", "sm-plus"]) phone[`--text-${step}`] = px(Math.max(14, step === "sm-plus" ? s.md : s.sm));
    for (const step of ["md", "md-plus", "base"]) phone[`--text-${step}`] = px(Math.max(16, step === "base" ? s.base : s.md));
    phone["--text-lg"] = px(Math.max(18, s.lg));
  }
  if (t.type?.doc && t.type.doc < 16) phone["--doc-text-size"] = "16px";
  if (Object.keys(phone).length) parts.push(`@media ${TOUCH_PHONE_MEDIA}{${scope}{${declarations(phone)}}}`);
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
export const themeBackground = (theme: Pick<ThemeFile, "tokens"> | null | undefined) => (theme ? { light: theme.tokens.colors.light.bg, dark: theme.tokens.colors.dark.bg } : null);
