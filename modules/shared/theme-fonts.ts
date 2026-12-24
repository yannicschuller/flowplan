export type FontCategory = "sans" | "serif" | "mono";

export type Face = { style: "normal" | "italic"; weight: string; file: string };

export type BundledFont = {
  id: string;
  name: string;
  category: FontCategory;
  // Faces of public/fonts/theme: `file` without the subset, e.g.
  // "inter-{subset}-wght-normal" for inter-latin-wght-normal.woff2.
  faces: Face[];
  // Flowplan's own faces (already in fonts.css) and the system's fonts.
  builtin?: boolean;
};

const variable = (prefix: string, weight: string, italic = true): Face[] => [
  { style: "normal", weight, file: `${prefix}-{subset}-wght-normal` },
  ...(italic ? [{ style: "italic" as const, weight, file: `${prefix}-{subset}-wght-italic` }] : []),
];

export const SYSTEM_FONT = "system";
// The platform's interface face in every slot, headings too ("system" is a
// serif there; the theme Clear, #1699).
export const SYSTEM_SANS_FONT = "system-sans";

export const BUNDLED_FONTS: BundledFont[] = [
  { id: "instrument-sans", name: "Instrument Sans", category: "sans", faces: [], builtin: true },
  { id: "instrument-serif", name: "Instrument Serif", category: "serif", faces: [], builtin: true },
  { id: "jetbrains-mono", name: "JetBrains Mono", category: "mono", faces: [], builtin: true },
  { id: SYSTEM_FONT, name: "System", category: "sans", faces: [], builtin: true },
  { id: SYSTEM_SANS_FONT, name: "System Sans", category: "sans", faces: [], builtin: true },
  // Sans serif
  { id: "inter", name: "Inter", category: "sans", faces: variable("inter", "100 900") },
  { id: "atkinson-hyperlegible-next", name: "Atkinson Hyperlegible Next", category: "sans", faces: variable("atkinson-hyperlegible-next", "200 800") },
  { id: "ibm-plex-sans", name: "IBM Plex Sans", category: "sans", faces: variable("ibm-plex-sans", "100 700") },
  { id: "source-sans-3", name: "Source Sans 3", category: "sans", faces: variable("source-sans-3", "200 900") },
  { id: "nunito-sans", name: "Nunito Sans", category: "sans", faces: variable("nunito-sans", "200 1000") },
  { id: "work-sans", name: "Work Sans", category: "sans", faces: variable("work-sans", "100 900") },
  { id: "lexend", name: "Lexend", category: "sans", faces: variable("lexend", "100 900", false) },
  // Serif
  { id: "source-serif-4", name: "Source Serif 4", category: "serif", faces: variable("source-serif-4", "200 900") },
  { id: "lora", name: "Lora", category: "serif", faces: variable("lora", "400 700") },
  { id: "literata", name: "Literata", category: "serif", faces: variable("literata", "200 900") },
  { id: "merriweather", name: "Merriweather", category: "serif", faces: variable("merriweather", "300 900") },
  { id: "eb-garamond", name: "EB Garamond", category: "serif", faces: variable("eb-garamond", "400 800") },
  // Monospace
  {
    id: "ibm-plex-mono",
    name: "IBM Plex Mono",
    category: "mono",
    faces: [
      ...["400", "500", "600", "700"].map((weight) => ({ style: "normal" as const, weight, file: `ibm-plex-mono-{subset}-${weight}-normal` })),
      { style: "italic", weight: "400", file: "ibm-plex-mono-{subset}-400-italic" },
    ],
  },
  { id: "fira-code", name: "Fira Code", category: "mono", faces: variable("fira-code", "300 700", false) },
  { id: "source-code-pro", name: "Source Code Pro", category: "mono", faces: variable("source-code-pro", "200 900") },
];

export const BUNDLED_FONT_IDS = BUNDLED_FONTS.map((f) => f.id);

// A workspace's own uploaded face: "custom:<id>" (modules/appearance/workspace-fonts.ts).
export const CUSTOM_PREFIX = "custom:";
