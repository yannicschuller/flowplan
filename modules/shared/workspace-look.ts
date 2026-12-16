import { z } from "zod";
import { BUNDLED_FONT_IDS, CUSTOM_PREFIX, type FontCategory } from "@/modules/shared/theme-fonts";

// ---- Backgrounds ----

export type Surfaces = { bg: string; surface: string; sidebar: string; hover: string; border: string };

export type BackgroundPreset = { id: string; light: Surfaces; dark: Surfaces };

// Curated tints only (no free background colours): the text colours of
// app/globals.css keep their contrast on each (tests/workspace-theme.test.ts).
export const BACKGROUND_PRESETS = [
  {
    id: "standard",
    light: { bg: "#ffffff", surface: "#f6f5f4", sidebar: "#f8f8f7", hover: "#efefee", border: "#e6e6e6" },
    dark: { bg: "#202020", surface: "#262626", sidebar: "#252525", hover: "#313131", border: "#383838" },
  },
  {
    id: "neutral",
    light: { bg: "#fbfbfb", surface: "#f5f5f5", sidebar: "#f2f2f2", hover: "#e9e9e9", border: "#e2e2e2" },
    dark: { bg: "#161616", surface: "#1d1d1d", sidebar: "#121212", hover: "#292929", border: "#2f2f2f" },
  },
  {
    id: "cool",
    light: { bg: "#f9fbfd", surface: "#f2f5f9", sidebar: "#eef2f7", hover: "#e4e9f0", border: "#dbe2eb" },
    dark: { bg: "#13161c", surface: "#1a1e25", sidebar: "#0f1217", hover: "#252a33", border: "#2b313b" },
  },
  {
    id: "sepia",
    light: { bg: "#fcf9f2", surface: "#f7f2e8", sidebar: "#f5efe3", hover: "#ede5d5", border: "#e5dbc7" },
    dark: { bg: "#1a1713", surface: "#221e19", sidebar: "#15130f", hover: "#2e2921", border: "#352f26" },
  },
] as const satisfies readonly BackgroundPreset[];

export type BackgroundId = (typeof BACKGROUND_PRESETS)[number]["id"];

export const BACKGROUND_IDS = BACKGROUND_PRESETS.map((p) => p.id);

// ---- The stored look ----

export const hex = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i, "Farbe als #rrggbb angeben.")
  .transform((v) => v.toLowerCase());

const fontRef = z
  .string()
  .max(60)
  .refine((v) => BUNDLED_FONT_IDS.includes(v) || new RegExp(`^${CUSTOM_PREFIX}[0-9a-f-]{36}$`, "i").test(v), "Unbekannte Schrift.");

export const workspaceThemeSchema = z
  .object({
    accent: hex.nullable().optional(),
    // The mark's own colour (#591); absent or null: it follows the accent.
    logoColor: hex.nullable().optional(),
    background: z.enum(BACKGROUND_IDS).optional(),
    fonts: z
      .object({ ui: fontRef.optional(), display: fontRef.optional(), mono: fontRef.optional() })
      .strict()
      .optional(),
  })
  .strict();

export type WorkspaceTheme = z.infer<typeof workspaceThemeSchema>;

// ---- A person's own look (#796) ----

// Settings → Darstellung & Sprache → "Darstellung in Arbeitsbereichen":
// whose look one person sees, in every workspace and on all devices – the
// workspace's (its owners' choice), Flowplan's own, or their own accent and
// background tint. Kept in users.plain_look (0, 1, 2; an older version reads
// 2 as Flowplan's own look) and users.personal_look (the colours, kept while
// another choice is active). An own look is derived exactly like a
// workspace's (palette, contrast, the mark follows the accent); it has no
// typefaces – the personal font (modules/appearance/personal-font.ts) stays as it is.
export type LookChoice = "workspace" | "flowplan" | "own";

export const personalLookSchema = z.object({ accent: hex, background: z.enum(BACKGROUND_IDS).optional() }).strict();

export type PersonalLook = z.infer<typeof personalLookSchema>;

// An uploaded face as the look needs it (modules/appearance/workspace-fonts.ts).
export type ThemeFont = { id: string; name: string; format: "woff2" | "woff" | "truetype" | "opentype"; variable: boolean; category?: FontCategory };

// What the app, published pages and forms get: the look and the faces it
// may use (in the settings: all the workspace has).
export type WorkspaceLook = { theme: WorkspaceTheme | null; fonts: ThemeFont[] };
