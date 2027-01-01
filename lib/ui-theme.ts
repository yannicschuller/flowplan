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
import { BUNDLED_FONT_IDS, CUSTOM_PREFIX, DEFAULT_FONTS, FONT_SLOTS, WORKSPACE_FONT, customFontId, type FontSlot } from "./theme-fonts";
import { type ThemeSwitches } from "./ui-theme-switches";
import { MIN_CONTRAST, contrast, luminance, oklchToHex, type Mode, type WorkspaceTheme } from "./workspace-theme";

export * from "./ui-theme-switches";
export * from "./ui-theme-css";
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
// instance (export, marketplace) without uploaded faces. "workspace" (#1882)
// takes the face of the workspace that is open (withWorkspaceFonts); a slot
// left out is Flowplan's own face, as before.
const fontRef = z
  .string()
  .max(60)
  .refine((v) => v === WORKSPACE_FONT || BUNDLED_FONT_IDS.includes(v) || new RegExp(`^${CUSTOM_PREFIX}[0-9a-f-]{36}$`, "i").test(v), "font");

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

export const switchesSchema = z
  .object({
    sidebarLayout: z.enum(["classic", "plain"]).optional(),
    sidebarFooter: z.boolean().optional(),
    quietActiveRow: z.boolean().optional(),
    formattingToolbar: z.enum(["always", "on-demand"]).optional(),
    propertyRow: z.enum(["always", "hover"]).optional(),
    viewTools: z.enum(["row", "icons"]).optional(),
    topbar: z.enum(["classic", "quiet"]).optional(),
    emptyPageStarters: z.boolean().optional(),
    pageStartersPlace: z.enum(["text", "bottom"]).optional(),
    documentListButton: z.boolean().optional(),
    defaultPageIcon: z.boolean().optional(),
    subpageButton: z.boolean().optional(),
    quietTree: z.boolean().optional(),
  })
  .strict();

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

export type ContrastProblem = { mode: Mode; role: "text" | "secondary" | "muted"; on: "bg" | "surface" | "sidebar" | "hover"; ratio: number; reversed?: true };
// Text, secondary and muted text must reach 4.5:1 on the page, the raised
// surfaces and the sidebar in both modes (as Flowplan's own colours do,
// DESIGN.md); the accent is fitted instead (lib/workspace-theme.ts
// derivePalette), never refused. Text and secondary text also on the hover
// colour, where the theme sets one. And the light mode is dark text on
// light surfaces, the dark mode the other way round (else: `reversed`):
// what a theme does not set – warnings, tags, native fields – is made for
// that and would be unreadable.
export function contrastProblems(tokens: Pick<ThemeTokens, "colors">): ContrastProblem[] {
  const problems: ContrastProblem[] = [];
  for (const mode of ["light", "dark"] as const) {
    const c = tokens.colors[mode];
    for (const role of ["text", "secondary", "muted"] as const)
      for (const on of ["bg", "surface", "sidebar", "hover"] as const) {
        const ground = c[on];
        if (!ground || (on === "hover" && role === "muted")) continue;
        const ratio = Math.round(contrast(c[role], ground) * 100) / 100;
        if (contrast(c[role], ground) < MIN_CONTRAST - 1e-6) problems.push({ mode, role, on, ratio });
        else if (luminance(c[role]) > luminance(ground) !== (mode === "dark")) problems.push({ mode, role, on, ratio, reversed: true });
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

function mapFonts(theme: ThemeFile, face: (ref: string, slot: FontSlot) => string | null | undefined): ThemeFile {
  const fonts: NonNullable<ThemeTokens["fonts"]> = {};
  for (const slot of FONT_SLOTS) {
    const ref = theme.tokens.fonts?.[slot];
    const next = ref && face(ref, slot);
    if (next) fonts[slot] = next;
  }
  const tokens = { ...theme.tokens, fonts };
  if (!Object.keys(fonts).length) delete (tokens as ThemeTokens).fonts;
  return { ...theme, tokens };
}
// Without uploaded faces: a person's or the instance's theme is used in
// other workspaces too. Their slots go back to the default.
export const withoutUploadedFonts = (theme: ThemeFile) => mapFonts(theme, (ref) => (customFontId(ref) ? null : ref));
// What leaves the instance (a file, a package) names bundled faces only:
// neither uploaded ones nor "workspace", which the marketplace and servers
// before 0.17.1 refuse.
export const portableTheme = (theme: ThemeFile) => mapFonts(theme, (ref) => (customFontId(ref) || ref === WORKSPACE_FONT ? null : ref));
// The theme as it shows in a workspace: "workspace" slots with the face of
// its look (uploaded or bundled), Flowplan's own where it has none. Whose
// colours a person chose for workspaces (lookChoice) does not matter here,
// as for everything else a theme sets.
export function withWorkspaceFonts(theme: ThemeFile, look: WorkspaceTheme | null | undefined): ThemeFile {
  if (!usesWorkspaceFonts(theme)) return theme;
  return mapFonts(theme, (ref, slot) => (ref === WORKSPACE_FONT ? look?.fonts?.[slot] : ref));
}
export const usesWorkspaceFonts = (theme: ThemeFile | null | undefined) => FONT_SLOTS.some((slot) => theme?.tokens.fonts?.[slot] === WORKSPACE_FONT);
// How far a theme as it shows (withWorkspaceFonts done) leaves the
// workspace's typefaces: all of them, some the workspace chose, or none.
export function keptFonts(theme: ThemeFile, look: WorkspaceTheme | null | undefined): "all" | "some" | "none" {
  const face = (fonts: ThemeTokens["fonts"], slot: FontSlot) => fonts?.[slot] ?? DEFAULT_FONTS[slot];
  const kept = FONT_SLOTS.filter((slot) => face(theme.tokens.fonts, slot) === face(look?.fonts, slot));
  if (kept.length === FONT_SLOTS.length) return "all";
  return kept.some((slot) => face(look?.fonts, slot) !== DEFAULT_FONTS[slot]) ? "some" : "none";
}
// The file "Exportieren" writes; `readThemeFile` is its way back.
export const serializeTheme = (theme: ThemeFile) => `${JSON.stringify(portableTheme(theme), null, 2)}\n`;
export const readThemeFile = (text: string) => validateTheme(text);
export const themeFileName = (theme: ThemeFile) =>
  `${(theme.name.en || theme.name.de || "theme").replace(/[\u0000-\u001f\u007f\\/:*?"<>|]+/g, "-").trim().slice(0, 60) || "theme"}${THEME_EXTENSION}`;
export const themeName = (theme: Pick<ThemeFile, "name">, locale: string) => (locale === "de" ? theme.name.de || theme.name.en : theme.name.en || theme.name.de) || "";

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
      light: { bg: "#fcfbf8", surface: "#f6f4ef", sidebar: "#f3f1eb", hover: "#ebe8e0", border: "#e4e0d6", text: "#1d1c22", secondary: "#5e5a66", muted: "#696572", accent: "#3b3fd8" },
      dark: { bg: "#16151b", surface: "#1d1c23", sidebar: "#121117", hover: "#29272f", border: "#2e2c35", text: "#ecebf1", secondary: "#b3afbd", muted: "#9995a3", accent: "#959bff" },
    },
    fonts: { ui: "instrument-sans", display: "instrument-serif", mono: "jetbrains-mono" },
    type: { base: 14, sidebar: 13, section: 15, doc: 15, docLeading: 1.85, title: 38, titleWeight: 650, titleTracking: -0.028 },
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
    fonts: { ui: "system", display: "system-sans" },
    type: { base: 16, sidebar: 14, section: 18, doc: 16, docLeading: 1.5, title: 40, titleWeight: 700, titleTracking: -0.025 },
    density: { sidebarRow: 30, control: 32 },
    radius: { panel: 10, control: 7 },
    spacing: 1,
  },
  {
    sidebarLayout: "plain",
    sidebarFooter: true,
    quietActiveRow: true,
    formattingToolbar: "on-demand",
    propertyRow: "hover",
    viewTools: "icons",
    topbar: "quiet",
    emptyPageStarters: true,
    pageStartersPlace: "bottom",
    documentListButton: false,
    defaultPageIcon: false,
    subpageButton: false,
    quietTree: true,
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
  // What the source says about itself is not true of the copy.
  delete copy.description;
  return copy;
};
