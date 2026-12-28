// Values as spreadsheet files write them: colors, alignments and formulas.
import type { Tag } from "./package";
import type { Color, HorizontalAlignment } from "@ironcalc/wasm";

const PALETTE = "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF 000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333".split(" ");
export function colourOf(tag: Tag | undefined): Color {
  if (!tag) return undefined;
  const { rgb, theme, tint, indexed } = tag.at;
  if (theme !== undefined && +theme >= 0 && +theme < 12) return [+theme, Number(tint ?? 0) || 0];
  if (rgb && /^[\da-f]{6,8}$/i.test(rgb)) return `#${rgb.slice(-6).toUpperCase()}`;
  if (indexed !== undefined && PALETTE[+indexed]) return `#${PALETTE[+indexed]}`;
  return undefined;
}
export const ACROSS: HorizontalAlignment[] = ["general", "left", "center", "right", "fill", "justify", "centerContinuous", "distributed"];
// In the look of a cell the engine gives and takes these in lower case only,
// for an area as files write them.
export const alignName = (one: HorizontalAlignment) => ACROSS.find((known) => known.toLowerCase() === one.toLowerCase()) ?? one;
// Newer functions are written with a prefix in files (write.ts puts it back).
export const bare = (formula: string) => formula.replace(/_xlfn\.ANCHORARRAY\(([^()]+)\)/g, "$1#").replace(/_xlfn\.(?:_xlws\.)?|_xlpm\./g, "");
