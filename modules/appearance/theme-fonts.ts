// The typefaces a workspace can choose for its look (#196, modules/appearance/workspace-theme.ts):
// Flowplan's own three (public/fonts.css), the system's fonts, and a set
// served with the app from public/fonts/theme (woff2 from the @fontsource
// packages, latin and latin-ext, variable where the face has a variable
// cut; all SIL Open Font License 1.1, see LICENSE-*.txt there). Nothing is
// fetched from a font service. The @font-face rules of a bundled face are
// written only into the look of a workspace that uses it, and a browser
// downloads a face only when text is set in it – the default look loads
// nothing beyond fonts.css. Free of React and the DOM.

import { type FontCategory, type Face, SYSTEM_FONT, SYSTEM_SANS_FONT, BUNDLED_FONTS, CUSTOM_PREFIX } from "@/modules/shared/theme-fonts";
export { type FontCategory, type BundledFont, SYSTEM_FONT, SYSTEM_SANS_FONT, BUNDLED_FONTS, BUNDLED_FONT_IDS, CUSTOM_PREFIX } from "@/modules/shared/theme-fonts";
export type FontSlot = "ui" | "display" | "mono";
export const FONT_SLOTS: FontSlot[] = ["ui", "display", "mono"];

export const bundledFont = (id: string | null | undefined) => BUNDLED_FONTS.find((f) => f.id === id);

// The look as it is without a choice (app/globals.css).
export const DEFAULT_FONTS = { ui: "instrument-sans", display: "instrument-serif", mono: "jetbrains-mono" } satisfies Record<FontSlot, string>;

const CJK_SANS = `"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC"`;
const FALLBACK = {
  sans: `ui-sans-serif, system-ui, -apple-system, "Segoe UI", ${CJK_SANS}, sans-serif`,
  serif: `"Iowan Old Style", Georgia, "Songti SC", "Noto Serif SC", serif`,
  mono: `ui-monospace, "SF Mono", Menlo, "PingFang SC", monospace`,
} satisfies Record<FontCategory, string>;
// "System" in each slot: the platform's own interface, serif and code faces.
const SYSTEM_STACK = {
  ui: `system-ui, -apple-system, "Segoe UI", Roboto, ${CJK_SANS}, sans-serif`,
  display: `ui-serif, "Iowan Old Style", Georgia, "Songti SC", "Noto Serif SC", serif`,
  mono: `ui-monospace, "SF Mono", Menlo, Consolas, "PingFang SC", monospace`,
} satisfies Record<FontSlot, string>;
const SLOT_CATEGORY = { ui: "sans", display: "serif", mono: "mono" } satisfies Record<FontSlot, FontCategory>;

export const customFontId = (ref: string | null | undefined) =>
  ref?.startsWith(CUSTOM_PREFIX) ? ref.slice(CUSTOM_PREFIX.length) : null;
// The family name of an uploaded face in CSS: from its id only, never
// from the name its owner gave it.
export const customFamily = (id: string) => `wsf-${id.replace(/[^0-9a-f-]/gi, "")}`;

// The CSS font-family list for a choice in a slot.
export function fontStack(slot: FontSlot, ref: string, custom?: { category?: FontCategory }) {
  const id = customFontId(ref);
  if (id) return `"${customFamily(id)}", ${FALLBACK[custom?.category ?? SLOT_CATEGORY[slot]]}`;
  if (ref === SYSTEM_FONT) return SYSTEM_STACK[slot];
  if (ref === SYSTEM_SANS_FONT) return SYSTEM_STACK.ui;
  const font = bundledFont(ref);
  if (!font) return null;
  return `"${font.name}", ${FALLBACK[font.category]}`;
}

const LATIN = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const LATIN_EXT = "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";
export const FONT_DIR = "/fonts/theme";

const FONT_SUBSETS = [
  { name: "latin", range: LATIN },
  { name: "latin-ext", range: LATIN_EXT },
];

function faceFiles(face: Face) {
  return FONT_SUBSETS.map(({ name, range }) => ({
    file: `${face.file.replace("{subset}", name)}.woff2`,
    range,
  }));
}

// The @font-face rules of a bundled face (none for the built-in ones).
export function bundledFontFaces(id: string) {
  const font = bundledFont(id);
  if (!font) return "";
  return font.faces
    .flatMap((face) =>
      faceFiles(face).map(
        ({ file, range }) =>
          `@font-face{font-family:"${font.name}";font-style:${face.style};font-display:swap;font-weight:${face.weight};src:url("${FONT_DIR}/${file}") format("woff2");unicode-range:${range}}`,
      ),
    )
    .join("\n");
}
// Every file of public/fonts/theme the catalogue names (tests check both ways).
export const bundledFontFiles = () =>
  BUNDLED_FONTS.flatMap((font) => font.faces.flatMap(faceFiles).map(({ file }) => file));
