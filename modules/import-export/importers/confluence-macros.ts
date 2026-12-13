// Confluence's knowledge-base macros (#807) as Flowplan blocks
// (modules/document-model/page-blocks.ts), for both exports (modules/import-export/importers/confluence.ts):
//
//   toc                     → table of contents block (maxLevel up to 4)
//   children                → sub-page list (depth 1–3, sort by title/modified)
//   recently-updated        → "recently updated" (max → 5/10/20/50, @all → workspace)
//   status                  → inline status badge (colour and title)
//   excerpt / excerpt-include → a synced block (the XML export only)
//   details (page properties) → the page's properties, the table stays
//   detailssummary (report) → sub-page list (depth 3) filtered by the label
import { attr, byTag, children, esc, find, hasClass, isElement, text, type ChildNode, type Element } from "./html";
import { importLookup } from "./types";
import type { FrontmatterValue } from "../frontmatter";

export type MacroParam = (name: string) => string;

// A status macro, renamed to <ac:status> before parsing so that it stays
// inside its paragraph.
export const STATUS_MACRO = /<ac:structured-macro\b([^>]*\bac:name="status"[^>]*)(?<!\/)>([\s\S]*?)<\/ac:structured-macro>/g;
export const excerptRef = (pageKey: string) => `excerpt:${pageKey}`;

export function tocHtml(param: MacroParam) {
  const level = Number(param("maxLevel"));
  return `<div data-toc-block="${level >= 1 ? Math.min(4, Math.floor(level)) : 3}"></div>`;
}
export function subPagesHtml(param: MacroParam, fixed: { depth?: number; tag?: string } = {}) {
  const asked = param("all") === "true" ? 3 : Number(param("depth"));
  const depth = fixed.depth ?? (asked >= 3 ? 3 : asked === 2 ? 2 : 1);
  const sort = { title: "title", modified: "updated" }[param("sort").toLowerCase()] || "tree";
  return `<div data-sub-pages="${esc(JSON.stringify({ depth, sort, ...(!!fixed.tag && { tag: fixed.tag }) }))}"></div>`;
}
export function recentHtml(param: MacroParam) {
  const max = Number(param("max")) || 15;
  const limit = [5, 10, 20, 50].find((n) => n >= max) ?? 50;
  const scope = /@all|\*/.test(param("spaces") || param("spaceKeys")) ? "workspace" : "space";
  return `<div data-recent-pages="${esc(JSON.stringify({ scope, limit, journal: false }))}"></div>`;
}
const COLOURS = { grey: "gray", gray: "gray", red: "red", yellow: "yellow", green: "green", blue: "blue", purple: "purple" };
export function statusHtml(title: string, colour: string) {
  const color = importLookup(COLOURS, colour.trim().toLowerCase()) || "gray";
  return `<span data-status-badge="${color}">${esc(title.trim() || colour.trim() || "Status")}</span>`;
}
// The label a page properties report lists: its `label` parameter or the
// first label of its CQL.
export function reportLabel(param: MacroParam) {
  const direct = param("label") || param("labels");
  if (direct) return direct.split(/[,\s]+/)[0].trim().slice(0, 100);
  return /label\s*(?:=|in)\s*\(?\s*"([^"]+)"/i.exec(param("cql"))?.[1]?.trim().slice(0, 100) || "";
}

// The text of a property value: a status lozenge by its title, macro
// parameters left out.
function valueText(node: ChildNode): string {
  if (!isElement(node)) return text(node);
  if (node.name === "ac:parameter") return "";
  if (node.name === "ac:status" || (node.name === "ac:structured-macro" && attr(node, "ac:name") === "status")) {
    const title = children(node).find((c) => c.name === "ac:parameter" && attr(c, "ac:name") === "title");
    return title ? text(title).trim() : "";
  }
  if (node.name === "br" || node.name === "p" || node.name === "li") return ` ${node.children.map(valueText).join("")} `;
  return node.children.map(valueText).join("");
}
const clean = (value: string) => value.replace(/\s+/g, " ").trim();
// The key/value rows of a page properties macro's table (a heading cell
// and a value per row, or a row of headings over a row of values).
export function pagePropertiesOf(containers: Element[]): Record<string, FrontmatterValue> | null {
  const properties: Record<string, FrontmatterValue> = {};
  for (const table of containers.flatMap((c) => find(c, byTag("table")))) {
    const rows = find(table, byTag("tr")).map((tr) => children(tr).filter((c) => c.name === "th" || c.name === "td"));
    const headed = rows.length >= 2 && rows[0].length > 1 && rows[0].every((c) => c.name === "th") && !rows[1].some((c) => c.name === "th");
    const pairs: [Element, Element][] = headed
      ? rows[0].map((head, i): [Element, Element] => [head, rows[1][i]]).filter(([, value]) => !!value)
      : rows.filter((cells) => cells.length >= 2).map((cells) => [cells[0], cells[1]]);
    for (const [head, value] of pairs) {
      const key = clean(text(head)).slice(0, 100);
      if (key && !(key in properties)) properties[key] = clean(valueText(value)).slice(0, 2000);
    }
  }
  return Object.keys(properties).length ? properties : null;
}

// Labels (Label objects, their Labelling of a page) by page id.
export function labelsByPage(objects: Element[], pages: Map<string, unknown>) {
  const ownId = (el: Element) => text(children(el).find((c) => c.name === "id") || []).trim();
  const prop = (el: Element, name: string) => children(el).find((c) => c.name === "property" && attr(c, "name") === name);
  const ref = (el: Element, name: string) => {
    const found = prop(el, name);
    return found ? text(children(found).find((c) => c.name === "id") || []).trim() : "";
  };
  const names = new Map<string, string>();
  for (const el of objects.filter((o) => attr(o, "class") === "Label")) {
    const namespace = prop(el, "namespace");
    const name = prop(el, "name");
    // Personal labels ("my:") stay with their owner.
    if (name && (!namespace || text(namespace).trim() !== "my")) names.set(ownId(el), text(name).trim().slice(0, 100));
  }
  const byPage = new Map<string, string[]>();
  for (const el of objects.filter((o) => attr(o, "class") === "Labelling")) {
    const page = ref(el, "content");
    const name = names.get(ref(el, "label"));
    if (!name || !pages.has(page)) continue;
    const list = byPage.get(page) ?? byPage.set(page, []).get(page)!;
    if (!list.includes(name)) list.push(name);
  }
  return byPage;
}

// The same macros in the HTML export, as Confluence renders them.
const LOZENGES: [string, string][] = [
  ["aui-lozenge-success", "green"],
  ["aui-lozenge-error", "red"],
  ["aui-lozenge-current", "yellow"],
  ["aui-lozenge-moved", "yellow"],
  ["aui-lozenge-complete", "blue"],
  ["aui-lozenge-progress", "purple"],
];
export function htmlMacro(el: Element): string | undefined {
  if (el.name === "div" && hasClass(el, "toc-macro")) return tocHtml(() => "");
  if (el.name === "ul" && hasClass(el, "childpages-macro"))
    return subPagesHtml(() => "", { depth: find(el, byTag("ul")).some((ul) => ul !== el) ? 2 : 1 });
  if (el.name === "div" && hasClass(el, "recently-updated")) return recentHtml(() => "");
  if (el.name === "span" && hasClass(el, "status-macro")) {
    const color = LOZENGES.find(([cls]) => hasClass(el, cls))?.[1] || "gray";
    return statusHtml(text(el), color);
  }
  return undefined;
}
