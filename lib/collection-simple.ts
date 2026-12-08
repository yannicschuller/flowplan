// The simple view of a collection's query (components/collection-editor.tsx):
// a few quick conditions – tag, space, type, last changed, created by – all
// of which must hold. A query that needs more (OR, NOT, groups, other keys,
// words, properties, a parse error) has no simple view: the editor then
// shows it only under "Erweitert" and leaves the stored text as it is.
import { isGroup, parseQuery, queryText, type Cond, type CondType } from "./collection-query";

export const SIMPLE_KINDS = ["tag", "in", "type", "updated", "creator"] as const satisfies readonly CondType[];
export type SimpleKind = (typeof SIMPLE_KINDS)[number];
export type SimpleCond = { type: SimpleKind; value: string };

const isSimpleKind = (type: string): type is SimpleKind => (SIMPLE_KINDS as readonly string[]).includes(type);

// The simple conditions of a query, or null when the simple view cannot
// show it. An empty query is no condition at all ([]).
export function simpleConditions(input: string): SimpleCond[] | null {
  if (!input.trim()) return [];
  const parsed = parseQuery(input);
  if (parsed.errors.length) return null;
  const node = parsed.node;
  if (!node) return [];
  const items = isGroup(node) ? (node.type === "and" && !node.not ? node.items : null) : [node];
  if (!items) return null;
  const out: SimpleCond[] = [];
  for (const item of items) {
    if (isGroup(item)) return null;
    const cond = item as Cond;
    if (cond.not || cond.quoted || !isSimpleKind(cond.type) || !cond.value.trim()) return null;
    out.push({ type: cond.type, value: cond.value });
  }
  return out;
}

// The query text of simple conditions (all of them required).
export function simpleQuery(conds: SimpleCond[]): string {
  if (!conds.length) return "";
  if (conds.length === 1) return queryText(conds[0]);
  return queryText({ type: "and", items: conds.map((c) => ({ type: c.type, value: c.value })) });
}

// Adds a condition: a tag joins the others (each one required), the other
// kinds hold one value, so a new one takes the place of the old.
export function addSimple(conds: SimpleCond[], next: SimpleCond): SimpleCond[] {
  const same = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
  if (next.type === "tag") return conds.some((c) => c.type === "tag" && same(c.value, next.value)) ? conds : [...conds, next];
  const at = conds.findIndex((c) => c.type === next.type);
  if (at < 0) return [...conds, next];
  return conds.map((c, i) => (i === at ? next : c)).filter((c, i) => i <= at || c.type !== next.type);
}

export const removeSimple = (conds: SimpleCond[], index: number) => conds.filter((_, i) => i !== index);

// How the editor starts: the stored text unchanged, its simple view (null:
// none) and whether "Erweitert" opens with it.
export function editorStart(query: string): { text: string; simple: SimpleCond[] | null; advanced: boolean } {
  const simple = simpleConditions(query);
  return { text: query, simple, advanced: simple === null };
}
