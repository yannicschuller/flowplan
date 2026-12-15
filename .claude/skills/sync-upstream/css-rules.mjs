// Style sheets by rule, for the port list and the Tailwind checks
// (tests/tailwind-converted.test.ts): the CSS counterpart of a top-level
// declaration is a rule, keyed by its selector and the at-rules around it.
//
// rewrites.json takes CSS entries next to the code ones, for styles the fork
// re-implemented (a module converted to Tailwind):
//
//   { "from": "modules/viewers/ui/html-viewer.css",   the fork path of the upstream style sheet
//     "names": ["*"],                                 every rule of it, or rules by key
//                                                     (".modal", "@media (max-width: 600px) › .modal"), and/or
//     "selectors": [".html-viewer-frame"],            rules with one of these selectors, and/or
//     "classes": ["wb-link"],                       exact class tokens in any style sheet, and/or
//     "prefixes": ["html-viewer-"],                   rules using a class with one of these prefixes, in any style sheet
//     "to": ["modules/viewers/ui/html-viewer.tsx"],   what holds the styles now (TSX, or the CSS that took the rules)
//     "note": "Tailwind: …" }
//
// A prefix is global: a rule upstream adds anywhere with such a class is
// rewritten too, and no style sheet but the entry's own `to` may keep one.
// A key is exact: the rule with that selector list under those at-rules, so a
// grouped rule the fork kept (`button, .dropdown-item, a`) is not taken along
// with the `.dropdown-item` rule it moved; and the `from` sheet may not have a
// rule of that key again (scripts/modules/tailwind-converted.mjs).
import postcss from "postcss";

/** @typedef {{ key: string, names: string[], ranges: [number, number][], selectors: string[], classes: string[] }} CssRule */

const CONTAINERS = new Set(["media", "supports", "container", "layer", "scope", "document", "starting-style"]);

// CSS escapes decoded: `\68 tml` → "html", `\:` → ":".
const unescape = (s) =>
  s.replace(/\\([0-9a-fA-F]{1,6})[ \t\r\n\f]?|\\([\s\S])/g, (_, hex, ch) => {
    if (!hex) return ch;
    const n = parseInt(hex, 16);
    return n === 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff) ? "\ufffd" : String.fromCodePoint(n);
  });
const ATTRIBUTE = /(?<!\\)\[(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\]"'])*\]/g;
const CLASS_ATTRIBUTE = /^\[\s*class\s*[~|^$*]?=\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s\]]+)(?:\s+[iIsS])?\s*\]$/;

// Class names in a selector: `.name` (escapes decoded) and the tokens of `[class…="…"]`.
export function classesOf(selector) {
  const out = [];
  for (const [attr] of selector.matchAll(ATTRIBUTE)) {
    const value = attr.match(CLASS_ATTRIBUTE)?.[1];
    if (value) out.push(...unescape(/^["']/.test(value) ? value.slice(1, -1) : value).split(/\s+/).filter(Boolean));
  }
  const rest = selector.replace(ATTRIBUTE, " ");
  for (const m of rest.matchAll(/\.((?:\\[0-9a-fA-F]{1,6}[ \t\r\n\f]?|\\[^\r\n\f]|[\w-]|[^\x00-\x7f])+)/g)) out.push(unescape(m[1]));
  return out;
}

const clean = (s) => s.replace(/\s+/g, " ").trim();

// Rules in source order, a selector's repeats merged into one entry (like overloads).
// The comments right above a rule belong to it; a nested rule belongs to its outermost rule.
/** @param {string} text @returns {CssRule[]} */
export function cssRulesOf(text) {
  const root = postcss.parse(text);
  const byKey = new Map();
  // outer.headers: the header lines of the at-rules around the node, which govern it;
  // outer.classes: the classes of the @scope preludes around it.
  const add = (key, node, selectors, startLine, outer) => {
    const classes = [];
    node.walkRules?.((r) => { classes.push(...r.selectors.flatMap(classesOf)); });
    classes.push(...selectors.flatMap(classesOf), ...outer.classes);
    const headers = outer.headers;
    const r = byKey.get(key) ?? { key, names: [key], ranges: [], selectors: [], classes: [] };
    for (const h of headers) if (!r.ranges.some(([a, b]) => a === h[0] && b === h[1])) r.ranges.push(h);
    r.ranges.push([startLine, node.source.end.line]);
    for (const s of selectors) if (!r.selectors.includes(s)) r.selectors.push(s);
    for (const c of classes) if (!r.classes.includes(c)) r.classes.push(c);
    byKey.set(key, r);
  };
  const walk = (container, context, outer) => {
    // The comments right above the next node (no blank line between): { start, end }.
    let comment = null;
    for (const node of container.nodes ?? []) {
      const { line } = node.source.start;
      const touching = comment && comment.end + 1 >= line;
      if (node.type === "comment") {
        comment = { start: touching ? comment.start : line, end: node.source.end.line };
        continue;
      }
      const start = touching ? comment.start : line;
      comment = null;
      if (node.type === "rule") {
        const selectors = node.selectors.map(clean);
        add(context + selectors.join(", "), node, selectors, start, outer);
      } else if (node.type === "atrule" && CONTAINERS.has(node.name) && node.nodes) {
        // Its header (comments above, `@media …` up to `{`) belongs to every rule inside.
        const head = `@${node.name}${node.raws.afterName ?? ""}${node.raws.params?.raw ?? node.params}${node.raws.between ?? ""}`;
        const header = [start, line + head.split("\n").length - 1];
        const scoped = node.name === "scope" ? classesOf(node.params) : [];
        walk(node, `${context}@${node.name} ${clean(node.params)} › `, { headers: [...outer.headers, header], classes: [...outer.classes, ...scoped] });
      } else if (node.type === "atrule") {
        // @keyframes, @font-face, @property, @import: one unit each
        add(`${context}@${node.name}${node.params ? ` ${clean(node.params)}` : ""}`, node, [], start, outer);
      }
      // a declaration at the top level (nesting) stays module scope
    }
  };
  walk(root, "", { headers: [], classes: [] });
  return [...byKey.values()];
}

/**
 * The CSS entries of rewrites.json that cover a rule of `forkFile` (every one: a
 * grouped selector can have two destinations).
 * `rule` null: lines outside any rule (module scope), covered only by "*".
 * @param {{ from: string, names?: string[], selectors?: string[], classes?: string[], prefixes?: string[] }[]} rewrites
 * @param {string} forkFile @param {CssRule | null} rule
 */
export function cssRewritesOf(rewrites, forkFile, rule) {
  return rewrites.filter((r) => {
    if (r.from === forkFile && r.names?.includes("*")) return true;
    if (!rule) return false;
    if (r.from === forkFile && r.names?.includes(rule.key)) return true;
    if (r.from === forkFile && r.selectors?.some((s) => rule.selectors.includes(s))) return true;
    if (r.classes?.some((c) => rule.classes.includes(c))) return true;
    return !!r.prefixes?.some((p) => rule.classes.some((c) => c.startsWith(p)));
  });
}

export const isCssEntry = (r) => (r.from ?? "").endsWith(".css");
