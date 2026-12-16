// The cells of an editor table as plain text for "In Datenbank umwandeln"
// (#118, modules/database-model/table-database.ts): one row per table row, one cell per grid
// column (a merged cell counts in its first column, its other columns stay
// empty); formatting goes, a cell that is entirely one link keeps it.
import type { Node as PMNode } from "@tiptap/pm/model";
import { TableMap } from "@tiptap/pm/tables";
import { captionText } from "../document-model/block-captions";
import type { TableCell } from "@/modules/database-model/table-database";
import { escapeInline, safeHref, serializeInline, type InlineRun } from "@/modules/shared/inline-markdown";
import type { JsonValue } from "@/modules/shared/json-value";
import { z } from "zod";

function leafText(node: PMNode) {
  if (node.type.name === "hardBreak") return "\n";
  const attrs: Record<string, JsonValue | undefined> = node.attrs;
  if (node.type.name === "mention" && attrs.label) return `@${String(attrs.label)}`;
  for (const key of ["label", "title", "expression"])
    {
      const text = z.string().safeParse(attrs[key]).data;
      if (text) return text;
    }
  return "";
}

export function readCell(cell: PMNode): TableCell {
  const text = cell.textBetween(0, cell.content.size, "\n", leafText).replace(/[ \t]+\n/g, "\n").trim();
  // A cell that is only one link (all its text carries the same link).
  const links = new Set<string>();
  let unlinked = false;
  cell.descendants((node) => {
    // A page link as a chip (#466).
    if (node.type.name === "pageLink") {
      const href = z.string().safeParse(node.attrs.href).data;
      if (href) links.add(href);
      return;
    }
    if (!node.isText || !node.text?.trim()) return;
    const link = node.marks.find((m) => m.type.name === "link");
    const href = z.string().safeParse(link?.attrs.href).data;
    if (link && href !== undefined) links.add(href);
    else unlinked = true;
  });
  const href = !unlinked && links.size === 1 ? [...links][0] : undefined;
  const markdown = cellMarkdown(cell);
  return { text, ...(!!href && { href }), ...(markdown !== escapeInline(text) && { markdown }) };
}

// The cell's inline formatting as inline Markdown (#126): bold, italic,
// strike, code and web links; paragraphs and line breaks as line breaks.
function cellMarkdown(cell: PMNode): string {
  const runs: InlineRun[] = [];
  let blocks = 0;
  cell.descendants((node) => {
    if (node.isTextblock) {
      if (blocks++ > 0) runs.push({ text: "\n" });
      return true;
    }
    if (node.isText && node.text) {
      const run: InlineRun = { text: node.text };
      for (const mark of node.marks) {
        const name = mark.type.name;
        if (name === "bold") run.bold = true;
        if (name === "italic") run.italic = true;
        if (name === "strike") run.strike = true;
        if (name === "code") run.code = true;
        const href = z.string().safeParse(mark.attrs.href).data;
        if (name === "link" && href !== undefined) run.href = safeHref(href);
      }
      runs.push(run);
    } else if (node.type.name === "pageLink") {
      const run: InlineRun = { text: String(node.attrs.title || "") };
      for (const mark of node.marks) {
        if (mark.type.name === "bold") run.bold = true;
        if (mark.type.name === "italic") run.italic = true;
        if (mark.type.name === "strike") run.strike = true;
      }
      const href = z.string().safeParse(node.attrs.href).data;
      if (href !== undefined) run.href = safeHref(href);
      if (run.text) runs.push(run);
    } else if (node.isLeaf) {
      const text = leafText(node);
      if (text) runs.push({ text });
    }
    return true;
  });
  // As in `text`: no space before a line break, none at the ends.
  const md = serializeInline(runs);
  return md.replace(/[ \t]+\n/g, "\n").trim();
}

export function readTable(table: PMNode): TableCell[][] {
  const map = TableMap.get(table);
  const seen = new Set<number>();
  const rows: TableCell[][] = [];
  for (let r = 0; r < map.height; r++) {
    const row: TableCell[] = [];
    for (let c = 0; c < map.width; c++) {
      const offset = map.map[r * map.width + c];
      if (seen.has(offset)) {
        row.push({ text: "" });
        continue;
      }
      seen.add(offset);
      const cell = table.nodeAt(offset);
      row.push(cell ? readCell(cell) : { text: "" });
    }
    rows.push(row);
  }
  return rows;
}

// The name of the new database: the table's caption, else the nearest
// heading above the table, else empty (the server says "Tabelle").
export function tableTitle(doc: PMNode, tablePos: number): string {
  const table = doc.nodeAt(tablePos);
  const caption = captionText(table?.attrs.caption);
  if (caption) return caption.slice(0, 200);
  let heading = "";
  doc.nodesBetween(0, tablePos, (node, pos) => {
    if (node.type.name === "heading" && pos + node.nodeSize <= tablePos) heading = node.textContent.replace(/\s+/g, " ").trim();
    return pos < tablePos;
  });
  return heading.slice(0, 200);
}
