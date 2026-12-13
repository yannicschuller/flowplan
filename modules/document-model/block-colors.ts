// Block colours (#238): a text colour or a background colour for a whole
// block, chosen in its menu (Notion's ten: "default" and nine colours, the
// same nine as the text marks of modules/document-model/text-marks.ts). Stored as a name –
// data-block-color="red" or "red-background" – never as a colour value, so
// the theme decides the shade (globals.css, light and dark) and a pasted
// or imported value cannot inject styles. In Markdown a comment before the
// block keeps it: <!-- flowplan:color red --> (modules/import-export/markdown.ts,
// modules/import-export/markdown-html.ts); other Markdown tools ignore it.
import { z } from "zod";
import { Extension } from "@tiptap/core";

export const BLOCK_COLOR_NAMES = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;
export type BlockColorName = (typeof BLOCK_COLOR_NAMES)[number];
// The blocks that take a colour; a list takes it on its items.
export const BLOCK_COLOR_TYPES = ["paragraph", "heading", "listItem", "taskItem", "blockquote", "toggle"];
// Table cells take the same names (#240, modules/documents/table-commands.ts): a row,
// column or cell selection is coloured cell by cell.
export const CELL_COLOR_TYPES = ["tableCell", "tableHeader"];

// A valid colour value, or null.
const colorAttribute = z.preprocess((value) => value ?? null, z.string().nullable().catch(null));
export function blockColor(input: z.input<typeof colorAttribute>): string | null {
  const value = colorAttribute.parse(input);
  if (value === null) return null;
  const [name, kind, rest] = value.split("-");
  if (rest !== undefined || (kind !== undefined && kind !== "background")) return null;
  return BLOCK_COLOR_NAMES.some((entry) => entry === name) ? value : null;
}
export const BLOCK_COLOR_VALUES = BLOCK_COLOR_NAMES.flatMap((name) => [name, `${name}-background`]);

export function blockColorLabels(t: (de: string, en: string) => string) {
  return {
    gray: t("Grau", "Grey"),
    brown: t("Braun", "Brown"),
    orange: t("Orange", "Orange"),
    yellow: t("Gelb", "Yellow"),
    green: t("Grün", "Green"),
    blue: t("Blau", "Blue"),
    purple: t("Lila", "Purple"),
    pink: t("Pink", "Pink"),
    red: t("Rot", "Red"),
  } satisfies Record<BlockColorName, string>;
}

export const BlockColorAttribute = Extension.create({
  name: "blockColor",
  addGlobalAttributes() {
    return [
      {
        types: [...BLOCK_COLOR_TYPES, ...CELL_COLOR_TYPES],
        attributes: {
          blockColor: {
            default: null,
            parseHTML: (element) => blockColor(element.getAttribute("data-block-color")),
            renderHTML: (attributes) => {
              const color = blockColor(attributes.blockColor);
              return color ? { "data-block-color": color } : {};
            },
          },
        },
      },
    ];
  },
});

// The comment modules/import-export/markdown.ts writes before a coloured block.
export const blockColorComment = (value: z.input<typeof colorAttribute>) => {
  const color = blockColor(value);
  return color ? `<!-- flowplan:color ${color} -->` : "";
};
export const BLOCK_COLOR_COMMENT = /^<!-- flowplan:color ([a-z]+(?:-background)?) -->\s*$/;

// Cell colours of a table in Markdown (#240): one comment before the table
// lists them by row and column of the Markdown grid, e.g.
// <!-- flowplan:cells 0.1=red-background 2.0=blue --> (modules/import-export/markdown.ts,
// modules/import-export/markdown-html.ts).
export function cellColorsComment(colors: { row: number; column: number; color: unknown }[]) {
  const parts = colors.flatMap(({ row, column, color }) => {
    const value = blockColor(color);
    return value ? [`${row}.${column}=${value}`] : [];
  });
  return parts.length ? `<!-- flowplan:cells ${parts.join(" ")} -->` : "";
}
export const CELL_COLORS_COMMENT = /^<!-- flowplan:cells ((?:\d{1,4}\.\d{1,4}=[a-z]+(?:-background)?\s*)+)-->\s*$/;
// "0.1=red-background 2.0=blue" → the valid ones by "row.column".
export function parseCellColors(spec: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const part of spec.trim().split(/\s+/)) {
    const [at, value] = part.split("=");
    const color = blockColor(value);
    if (color && /^\d+\.\d+$/.test(at)) result.set(at, color);
  }
  return result;
}
