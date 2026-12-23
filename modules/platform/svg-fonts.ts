// Fonts for texts in SVG pictures that sharp (librsvg) draws. The Docker
// image has no system fonts: without these every letter would be an empty
// box. Flowplan ships fonts for its PDF files (modules/platform/workers/typst-child.mjs):
// Liberation Sans (Helvetica, Arial), Libertinus Serif, DejaVu Sans Mono
// and, in the image, Noto Sans for Chinese and Devanagari. A fontconfig
// file of our own names their folders; fonts of the system, where there are
// any, stay as a fallback. Read once, when the first text is drawn, so it is
// set up before sharp is loaded (modules/platform/sharp-module.ts). An own
// FONTCONFIG_FILE or FONTCONFIG_PATH wins.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const text = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const FALLBACK = ["Noto Sans SC", "Noto Sans TC", "Noto Sans Devanagari", "DejaVu Sans Mono"];
const ALIASES = {
  "sans-serif": "Liberation Sans",
  "system-ui": "Liberation Sans",
  Helvetica: "Liberation Sans",
  Arial: "Liberation Sans",
  serif: "Libertinus Serif",
  monospace: "DejaVu Sans Mono",
} satisfies Record<string, string>;

export function fontConfig(root: string, cache: string) {
  const dirs = [
    ["node_modules", "pdfjs-dist", "standard_fonts"],
    ["node_modules", "@typst-wasm", "fonts", "dist", "files"],
    ["vendor", "fonts"],
  ].map((parts) => `<dir>${text(join(root, ...parts))}</dir>`);
  const aliases = Object.entries(ALIASES).map(
    ([family, font]) => `<alias binding="same"><family>${family}</family><prefer>${[font, ...FALLBACK].map((name) => `<family>${name}</family>`).join("")}</prefer></alias>`,
  );
  return `<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "fonts.dtd">\n<fontconfig>\n${[...dirs, ...aliases, `<include ignore_missing="yes">/etc/fonts/fonts.conf</include>`, `<cachedir>${text(cache)}</cachedir>`].join("\n")}\n</fontconfig>\n`;
}
export function setUpSvgFonts() {
  if (process.env.FONTCONFIG_FILE || process.env.FONTCONFIG_PATH || process.platform === "win32") return;
  try {
    const folder = mkdtempSync(join(tmpdir(), "flowplan-fonts-"));
    const file = join(folder, "fonts.conf");
    writeFileSync(file, fontConfig(/*turbopackIgnore: true*/ process.cwd(), folder), { mode: 0o600 });
    process.env.FONTCONFIG_FILE = file;
  } catch {
    // Pictures without it show texts only where the system has fonts.
  }
}
