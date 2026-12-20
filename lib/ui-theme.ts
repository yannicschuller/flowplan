// Themes (docs/specs/themes.md): a theme sets the design tokens of the whole
// interface – colours for light and dark, the three typefaces of the
// workspace look, the type scale, density, corners and spacing – and a
// fixed list of layout switches. Nothing else: no CSS, no markup, no code
// (CSS can read out content and would break with every update, see
// lib/workspace-theme.ts). The file format "flowplan.theme" is also the
// payload of the marketplace's package kind "theme" (lib/marketplace-package.ts).
//
// Who sees which theme: a person's own choice (users.ui_theme) over the
// workspace's default set by its owners (workspaces.ui_theme) over
// "Flowplan", the default look of app/globals.css. With "Flowplan" the
// workspace look (#196) and a person's own colours (#796) apply as before;
// any other theme brings its own colours and typefaces instead. A person's
// typeface (#512), text size (#857) and corners (#1374) stay on top.
//
// Pure and client-safe: no React, no DOM, no database (the server part is
// lib/ui-themes-server.ts).
import { z } from "zod";
import { BUNDLED_FONT_IDS, CUSTOM_PREFIX, DEFAULT_FONTS, FONT_SLOTS, bundledFontFaces, customFontId, fontStack, type FontSlot } from "./theme-fonts";
import { TOUCH_PHONE_MEDIA } from "./phone-media";
import { MIN_CONTRAST, contrast, derivePalette, hexToOklch, logoColors, oklchToHex, parseHex, readableOn, toHex, type Mode, type Surfaces } from "./workspace-theme";

export const THEME_FORMAT = "flowplan.theme";
export const THEME_VERSION = 1;
export const THEME_EXTENSION = ".flowplan-theme.json";
export const THEME_LIMITS = { bytes: 16 * 1024, name: 60, description: 300, author: 80, perOwner: 50 } as const;
// The id of the default look; it has no tokens (app/globals.css as it is).
export const DEFAULT_THEME_ID = "flowplan";

// ---- Colours ----

// "#rrggbb" or "oklch(L C H)" (L 0–1 or 0–100 %, C 0–0.5, H 0–360, an
// optional "deg"); anything else is refused. Normalised to "#rrggbb".
const OKLCH = /^oklch\(\s*([0-9]*\.?[0-9]+)(%?)\s+([0-9]*\.?[0-9]+)\s+([0-9]*\.?[0-9]+)(?:deg)?\s*\)$/i;
export function parseColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  const m = OKLCH.exec(v);
  if (!m) return null;
  const l = Number(m[1]) / (m[2] ? 100 : 1);
  const c = Number(m[3]);
  const h = Number(m[4]);
  if (!(l >= 0 && l <= 1 && c >= 0 && c <= 0.5 && h >= 0 && h <= 360)) return null;
  return oklchToHex({ l, c, h: h % 360 });
}
const color = z.string().max(40).transform((v, ctx) => {
  const hex = parseColor(v);
  if (!hex) {
    ctx.addIssue({ code: "custom", message: "colour" });
    return z.NEVER;
  }
  return hex;
});

export const COLOR_ROLES = ["bg", "surface", "sidebar", "hover", "border", "text", "secondary", "muted", "accent"] as const;
export type ColorRole = (typeof COLOR_ROLES)[number];
const modeColors = z
  .object({ bg: color, surface: color, sidebar: color, hover: color.optional(), border: color, text: color, secondary: color, muted: color, accent: color })
  .strict();
export type ModeColors = z.infer<typeof modeColors>;

// ---- Typefaces ----

// Bundled faces (lib/theme-fonts.ts) or, in a workspace's own theme, one of
// its uploaded faces ("custom:<id>", checked on saving); a theme leaves the
// instance (export, marketplace) without uploaded faces.
const fontRef = z
  .string()
  .max(60)
  .refine((v) => BUNDLED_FONT_IDS.includes(v) || new RegExp(`^${CUSTOM_PREFIX}[0-9a-f-]{36}$`, "i").test(v), "font");

// ---- Numbers ----

const int = (min: number, max: number) => z.number().int().min(min).max(max);
const num = (min: number, max: number) => z.number().min(min).max(max);

export const tokensSchema = z
  .object({
    colors: z.object({ light: modeColors, dark: modeColors }).strict(),
    fonts: z.object({ ui: fontRef.optional(), display: fontRef.optional(), mono: fontRef.optional() }).strict().optional(),
    type: z
      .object({
        // The interface's base size; the scale's other steps follow it.
        base: int(13, 18).optional(),
        sidebar: int(12, 16).optional(),
        // Section titles (settings groups, the home page's sections).
        section: int(13, 24).optional(),
        // The text of documents and its line height.
        doc: int(14, 19).optional(),
        docLeading: num(1.3, 2).optional(),
        title: int(26, 48).optional(),
        titleWeight: int(500, 800)
          .refine((v) => v % 50 === 0, "weight")
          .optional(),
        titleTracking: num(-0.05, 0.02).optional(),
      })
      .strict()
      .optional(),
    density: z.object({ sidebarRow: int(26, 36).optional(), control: int(28, 40).optional() }).strict().optional(),
    radius: z.object({ panel: int(0, 20).optional(), control: int(0, 12).optional() }).strict().optional(),
    spacing: num(0.75, 1.25).optional(),
  })
  .strict();
export type ThemeTokens = z.infer<typeof tokensSchema>;

// ---- Layout switches ----

// The fixed list. Each is a real option of the components it names (docs:
// Themes); "classic" / false / "always" / "row" is Flowplan's own layout.
export const SWITCH_DEFAULTS = {
  // The sidebar's head as one row (collapse, inbox, new page) without the
  // logo, the workspace card and the "Neue Seite" button; Home and
  // Meetings as text tabs, then plain rows (My tasks, New page).
  sidebarLayout: "classic" as "classic" | "notion",
  // The workspace menu, settings, help and "Mehr" in one row at the
  // sidebar's foot instead of the workspace card at its top.
  sidebarFooter: false,
  // The open place's row grey and bold, quiet section titles.
  quietActiveRow: false,
  // The fixed formatting toolbar: always, or only on demand (the menu over
  // a selection and the slash menu) – the default for people who did not
  // choose themselves (Settings → Editor → Formatierungsleiste).
  formattingToolbar: "always" as "always" | "on-demand",
  // "+ Tag / + Eigenschaft" of a page without properties: always, or on
  // hovering or focusing the page's head.
  propertyRow: "always" as "always" | "hover",
  // A database view's filter, sort and tools: a row of chips under the
  // tabs, or icons next to the tabs (the chips open from the funnel).
  viewTools: "row" as "row" | "icons",
  // The top bar: as it is, or quiet – "Bearbeitet vor …", "Teilen" as text,
  // a button to copy the link, no workspace name in the path.
  topbar: "classic" as "classic" | "quiet",
  // An empty document offers "Loslegen mit" – database, templates, import,
  // more – below its first line.
  emptyPageStarters: false,
};
export type ThemeSwitches = typeof SWITCH_DEFAULTS;
export const switchesSchema = z
  .object({
    sidebarLayout: z.enum(["classic", "notion"]).optional(),
    sidebarFooter: z.boolean().optional(),
    quietActiveRow: z.boolean().optional(),
    formattingToolbar: z.enum(["always", "on-demand"]).optional(),
    propertyRow: z.enum(["always", "hover"]).optional(),
    viewTools: z.enum(["row", "icons"]).optional(),
    topbar: z.enum(["classic", "quiet"]).optional(),
    emptyPageStarters: z.boolean().optional(),
  })
  .strict();
export const SWITCH_IDS = Object.keys(SWITCH_DEFAULTS) as (keyof ThemeSwitches)[];
export const switchesOf = (raw?: Partial<ThemeSwitches> | null): ThemeSwitches => ({ ...SWITCH_DEFAULTS, ...(raw || {}) });

// ---- The file ----

const localized = (max: number, required: boolean) =>
  z
    .object({ de: z.string().trim().max(max).optional(), en: required ? z.string().trim().min(1).max(max) : z.string().trim().max(max).optional() })
    .strict();
export const themeFileSchema = z
  .object({
    format: z.literal(THEME_FORMAT),
    version: z.literal(THEME_VERSION),
    name: localized(THEME_LIMITS.name, true),
    description: localized(THEME_LIMITS.description, false).optional(),
    author: z.object({ name: z.string().trim().max(THEME_LIMITS.author) }).strict().optional(),
    tokens: tokensSchema,
    switches: switchesSchema.default({}),
  })
  .strict();
export type ThemeFile = z.infer<typeof themeFileSchema>;

// ---- Readability ----

export type ContrastProblem = { mode: Mode; role: "text" | "secondary" | "muted"; on: "bg" | "surface" | "sidebar"; ratio: number };
// Text, secondary and muted text must reach 4.5:1 on the page, the raised
// surfaces and the sidebar in both modes (as Flowplan's own colours do,
// DESIGN.md); the accent is fitted instead (lib/workspace-theme.ts
// derivePalette), never refused.
export function contrastProblems(tokens: Pick<ThemeTokens, "colors">): ContrastProblem[] {
  const problems: ContrastProblem[] = [];
  for (const mode of ["light", "dark"] as const) {
    const c = tokens.colors[mode];
    for (const role of ["text", "secondary", "muted"] as const)
      for (const on of ["bg", "surface", "sidebar"] as const) {
        const ratio = contrast(c[role], c[on]);
        if (ratio < MIN_CONTRAST - 1e-6) problems.push({ mode, role, on, ratio: Math.round(ratio * 100) / 100 });
      }
  }
  return problems;
}

export class ThemeError extends Error {
  constructor(
    message: string,
    readonly code: "too-large" | "json" | "format" | "invalid" | "contrast",
    readonly problems: ContrastProblem[] = [],
    // Where an invalid theme first went wrong ("tokens.colors.light.bg").
    readonly where = "",
  ) {
    super(message);
  }
}

// A theme as anyone may send it (a file, the marketplace, the editor):
// strictly checked – only known keys, colours as hex or oklch, fonts from
// the allow-list, numbers in their ranges, at most 16 KB – and refused
// when its text is unreadable.
export function validateTheme(raw: unknown, options: { customFonts?: boolean } = {}): ThemeFile {
  const json = typeof raw === "string" ? raw : JSON.stringify(raw ?? null);
  if (new TextEncoder().encode(json).length > THEME_LIMITS.bytes) throw new ThemeError("Das Theme ist größer als 16 KB.", "too-large");
  let data: unknown = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch {
      throw new ThemeError("Die Datei ist kein gültiges JSON.", "json");
    }
  }
  if (!data || typeof data !== "object" || (data as { format?: unknown }).format !== THEME_FORMAT) throw new ThemeError("Keine Theme-Datei (flowplan.theme).", "format");
  const parsed = themeFileSchema.safeParse(data);
  if (!parsed.success) {
    throw new ThemeError("Das Theme ist ungültig.", "invalid", [], parsed.error.issues[0]?.path.join(".") || "");
  }
  const theme = parsed.data;
  if (!options.customFonts && FONT_SLOTS.some((slot) => customFontId(theme.tokens.fonts?.[slot]))) throw new ThemeError("Das Theme ist ungültig.", "invalid", [], "tokens.fonts");
  const problems = contrastProblems(theme.tokens);
  if (problems.length) throw new ThemeError("Der Text wäre nicht gut lesbar (Kontrast unter 4,5 : 1).", "contrast", problems);
  return theme;
}

// Without uploaded faces (a file or package leaves the workspace): their
// slots go back to the default.
export function portableTheme(theme: ThemeFile): ThemeFile {
  const fonts = Object.fromEntries(Object.entries(theme.tokens.fonts ?? {}).filter(([, ref]) => !customFontId(ref)));
  const tokens = { ...theme.tokens, fonts: Object.keys(fonts).length ? fonts : undefined };
  if (!tokens.fonts) delete tokens.fonts;
  return { ...theme, tokens };
}
// The file "Exportieren" writes; `readThemeFile` is its way back.
export const serializeTheme = (theme: ThemeFile) => `${JSON.stringify(portableTheme(theme), null, 2)}\n`;
export const readThemeFile = (text: string) => validateTheme(text);
export const themeFileName = (theme: ThemeFile) =>
  `${(theme.name.en || theme.name.de || "theme").replace(/[\u0000-\u001f\u007f\\/:*?"<>|]+/g, "-").trim().slice(0, 60) || "theme"}${THEME_EXTENSION}`;
export const themeName = (theme: Pick<ThemeFile, "name">, locale: string) => (locale === "de" ? theme.name.de || theme.name.en : theme.name.en || theme.name.de) || "";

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
  }
  if (vars["--font-display"]) vars["--font-page-serif"] = "var(--font-display)";
  if (vars["--font-ui"]) vars["font-feature-settings"] = "normal";
  const type = tokens.type ?? {};
  if (type.base) {
    const s = typeScale(type.base);
    Object.assign(vars, { "--text-xs": px(s.xs), "--text-sm": px(s.sm), "--text-md": px(s.md), "--text-base": px(s.base), "--text-lg": px(s.lg), "--text-xl": px(s.xl) });
  }
  if (type.sidebar) vars["--sidebar-text-size"] = px(type.sidebar);
  if (type.section) vars["--section-title-size"] = px(type.section);
  if (type.doc) vars["--doc-text-size"] = px(type.doc);
  if (type.docLeading) vars["--doc-leading"] = String(type.docLeading);
  if (type.title) vars["--page-title-base"] = px(type.title);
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
// corners unless the person chose their own, phones kept at their minimum
// sizes (#639), and the bundled faces it uses. Empty for "Flowplan".
export function uiThemeCss(theme: ThemeFile | null | undefined, fonts: { id: string; category?: "sans" | "serif" | "mono" }[] = [], scope = "html:root") {
  if (!theme) return "";
  const t = theme.tokens;
  const light = { ...colorVariables(t.colors.light, "light").vars, ...shapeVariables(t, fonts) };
  const dark = colorVariables(t.colors.dark, "dark").vars;
  const parts = [`${scope}{${declarations(light)}}`, `${scope}[data-theme="dark"]{${declarations(dark)}}`];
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

// The data attributes of the layout switches on <html> and the app's root
// (app/ui-theme.css); none for Flowplan's own layout, so nothing changes.
export function switchAttributes(raw?: Partial<ThemeSwitches> | null): Record<string, string> {
  const s = switchesOf(raw);
  const out: Record<string, string> = {};
  if (s.sidebarLayout !== "classic") out["data-ui-sidebar"] = s.sidebarLayout;
  if (s.sidebarFooter) out["data-ui-sidebar-footer"] = "";
  if (s.quietActiveRow) out["data-ui-active-row"] = "quiet";
  if (s.propertyRow !== "always") out["data-ui-property-row"] = s.propertyRow;
  if (s.viewTools !== "row") out["data-ui-view-tools"] = s.viewTools;
  if (s.topbar !== "classic") out["data-ui-topbar"] = s.topbar;
  return out;
}
export const SWITCH_ATTRIBUTES = ["data-ui-sidebar", "data-ui-sidebar-footer", "data-ui-active-row", "data-ui-property-row", "data-ui-view-tools", "data-ui-topbar"] as const;

// ---- Who sees which ----

export type ThemeScope = "builtin" | "instance" | "workspace" | "user";
export type ThemeEntry = { id: string; scope: ThemeScope; theme: ThemeFile | null; ownerId?: string | null; editable?: boolean; updatedAt?: number };

// A person's choice over the workspace's default over Flowplan's – each
// only while it is available to them here (a theme of another workspace,
// or one deleted since, falls through).
export function resolveTheme(choice: string | null | undefined, workspaceDefault: string | null | undefined, available: readonly ThemeEntry[]) {
  const find = (id: string | null | undefined) => (id ? available.find((e) => e.id === id) : undefined);
  const own = find(choice);
  if (own) return { entry: own, source: "person" as const };
  const ws = find(workspaceDefault);
  if (ws) return { entry: ws, source: "workspace" as const };
  return { entry: available.find((e) => e.id === DEFAULT_THEME_ID) ?? { id: DEFAULT_THEME_ID, scope: "builtin" as const, theme: null }, source: "default" as const };
}

// ---- Built-in themes ----

const file = (name: ThemeFile["name"], description: NonNullable<ThemeFile["description"]>, tokens: ThemeTokens, switches: Partial<ThemeSwitches>): ThemeFile => ({
  format: THEME_FORMAT,
  version: THEME_VERSION,
  name,
  description,
  author: { name: "Flowplan" },
  tokens,
  switches,
});

// Flowplan's own colours and sizes (app/globals.css), for "Duplizieren und
// bearbeiten" – the theme itself has no tokens and changes nothing.
export const FLOWPLAN_THEME = file(
  { de: "Flowplan", en: "Flowplan" },
  { de: "Warmes Papier, dunkle Tinte und ein Ultramarin-Akzent – Flowplans eigenes Aussehen.", en: "Warm paper, dark ink and an ultramarine accent – Flowplan's own look." },
  {
    colors: {
      light: { bg: "#fcfbf8", surface: "#f6f4ef", sidebar: "#f3f1eb", hover: "#ebe8e0", border: "#e4e0d6", text: "#1d1c22", secondary: "#5e5a66", muted: "#6f6b78", accent: "#3b3fd8" },
      dark: { bg: "#16151b", surface: "#1d1c23", sidebar: "#121117", hover: "#29272f", border: "#2e2c35", text: "#ecebf1", secondary: "#b3afbd", muted: "#8e8a98", accent: "#959bff" },
    },
    fonts: { ui: "instrument-sans", display: "instrument-serif", mono: "jetbrains-mono" },
    type: { base: 14, sidebar: 13, section: 16, doc: 15, docLeading: 1.85, title: 38, titleWeight: 650, titleTracking: -0.028 },
    density: { sidebarRow: 30, control: 32 },
    radius: { panel: 12, control: 6 },
    spacing: 1,
  },
  {},
);

// Inspired by Notion (values from the AGPL fork knote's DESIGN.md): a
// neutral palette, one blue, larger and calmer type, a quiet sidebar.
export const CLEAR_THEME = file(
  { de: "Klar", en: "Clear" },
  {
    de: "Neutral und ruhig: weißes Blatt, ein Blau, große Schrift, eine schlichte Seitenleiste und Werkzeuge erst, wenn man sie braucht.",
    en: "Neutral and calm: a white sheet, one blue, large type, a plain sidebar and tools only when you need them.",
  },
  {
    colors: {
      light: { bg: "#ffffff", surface: "#f6f5f4", sidebar: "#f8f8f7", hover: "#efefee", border: "#e6e6e6", text: "#252522", secondary: "#514f4b", muted: "#696660", accent: "#0069c4" },
      dark: { bg: "#202020", surface: "#262626", sidebar: "#252525", hover: "#313131", border: "#383838", text: "#f0efed", secondary: "#c4c1bd", muted: "#a39f99", accent: "#62aef0" },
    },
    fonts: { ui: "system" },
    type: { base: 16, sidebar: 14, section: 18, doc: 16, docLeading: 1.5, title: 40, titleWeight: 700, titleTracking: -0.025 },
    density: { sidebarRow: 30, control: 32 },
    radius: { panel: 10, control: 7 },
    spacing: 1,
  },
  {
    sidebarLayout: "notion",
    sidebarFooter: true,
    quietActiveRow: true,
    formattingToolbar: "on-demand",
    propertyRow: "hover",
    viewTools: "icons",
    topbar: "quiet",
    emptyPageStarters: true,
  },
);

// Inspired by AppFlowy (AGPL-3.0; values from its Flutter colour scheme
// flowy_infra/lib/colorscheme/default_colorscheme.dart and
// base_appearance.dart): cool greys, a cyan accent, the platform's own
// typeface. Greys darkened where they missed 4.5:1.
export const LAGOON_THEME = file(
  { de: "Lagune", en: "Lagoon" },
  {
    de: "Kühle, helle Flächen und ein frisches Cyan: luftig, mit der Systemschrift und schwebender Formatierung.",
    en: "Cool, light surfaces and a fresh cyan: airy, with the system typeface and floating formatting.",
  },
  {
    colors: {
      light: { bg: "#ffffff", surface: "#f7f8fc", sidebar: "#f7f8fc", hover: "#eceef5", border: "#ededee", text: "#333333", secondary: "#4f4f4f", muted: "#686868", accent: "#00bcf0" },
      dark: { bg: "#1a202c", surface: "#232b38", sidebar: "#232b38", hover: "#363d49", border: "#3a3f49", text: "#e6ebf0", secondary: "#bbc3cd", muted: "#9aa3b1", accent: "#00bcf0" },
    },
    fonts: { ui: "system", mono: "source-code-pro" },
    type: { base: 14, sidebar: 14, section: 16, doc: 16, docLeading: 1.6, title: 32, titleWeight: 600, titleTracking: -0.01 },
    density: { sidebarRow: 30, control: 32 },
    radius: { panel: 8, control: 6 },
    spacing: 1,
  },
  { formattingToolbar: "on-demand", propertyRow: "hover", viewTools: "icons", topbar: "quiet" },
);

// Inspired by AFFiNE (MPL-2.0; values from @toeverything/theme, the
// toeverything/design repository, dist/style.css): near-monochrome
// surfaces, a clear blue, Inter at 15 px, rounder panels.
export const ATELIER_THEME = file(
  { de: "Atelier", en: "Atelier" },
  {
    de: "Fast schwarzweiß mit klarem Blau, Inter in 15 px und runden Panels – aufgeräumt wie ein Arbeitstisch.",
    en: "Almost black and white with a clear blue, Inter at 15 px and round panels – tidy like a workbench.",
  },
  {
    colors: {
      light: { bg: "#ffffff", surface: "#f4f4f5", sidebar: "#f4f4f5", hover: "#e9e9eb", border: "#e3e2e4", text: "#121212", secondary: "#56555b", muted: "#68676d", accent: "#1e96eb" },
      dark: { bg: "#141414", surface: "#252525", sidebar: "#1e1e1e", hover: "#303030", border: "#2e2e2e", text: "#eaeaea", secondary: "#b4b4b8", muted: "#9c9ca0", accent: "#1c9ee4" },
    },
    fonts: { ui: "inter", display: "inter" },
    type: { base: 15, sidebar: 14, section: 16, doc: 15, docLeading: 1.6, title: 36, titleWeight: 700, titleTracking: -0.02 },
    density: { sidebarRow: 30, control: 32 },
    radius: { panel: 12, control: 8 },
    spacing: 1,
  },
  { quietActiveRow: true, formattingToolbar: "on-demand", propertyRow: "hover", viewTools: "icons", topbar: "quiet" },
);

export const BUILTIN_THEMES: ThemeEntry[] = [
  { id: DEFAULT_THEME_ID, scope: "builtin", theme: null },
  { id: "clear", scope: "builtin", theme: CLEAR_THEME },
  { id: "lagoon", scope: "builtin", theme: LAGOON_THEME },
  { id: "atelier", scope: "builtin", theme: ATELIER_THEME },
];
export const BUILTIN_THEME_IDS = BUILTIN_THEMES.map((e) => e.id);
// The tokens a theme shows in the editor ("Flowplan" as its values).
export const editableCopy = (entry: ThemeEntry): ThemeFile => {
  const source = entry.theme ?? FLOWPLAN_THEME;
  const copy = structuredClone(source);
  copy.name = { de: `${source.name.de || source.name.en} (Kopie)`.slice(0, THEME_LIMITS.name), en: `${source.name.en} (copy)`.slice(0, THEME_LIMITS.name) };
  delete copy.author;
  return copy;
};
