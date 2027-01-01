// Tools that wait for the mouse stay reachable by touch (#1354). An iPad
// with a trackpad or a keyboard case reports `hover: hover` (and often
// `pointer: fine`) while the person still taps the screen: a tool that a
// `(hover: hover)` block hides until the pointer is over its row was out
// of reach for a finger. So every such block also needs
// `not (any-pointer: coarse)` – a device with a touch screen keeps the
// tools shown, as a phone or a tablet without a trackpad does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dirname, "..", "app");
const HIDES = /opacity:\s*0(?:\.[0-3]\d*)?\s*[;}]|visibility:\s*hidden|display:\s*none/;

// The `@media` blocks of a style sheet with their query and body.
function mediaBlocks(css: string) {
  const blocks: { query: string; body: string; line: number }[] = [];
  const re = /@media ([^{]+)\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css))) {
    let i = re.lastIndex,
      depth = 1;
    while (depth && i < css.length) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}") depth--;
      i++;
    }
    blocks.push({ query: m[1].trim(), body: css.slice(re.lastIndex, i - 1), line: css.slice(0, m.index).split("\n").length });
  }
  return blocks;
}

test("#1354: what a (hover: hover) block hides stays shown where a touch screen is", () => {
  const missing: string[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".css"))) {
    const css = readFileSync(join(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
    for (const { query, body, line } of mediaBlocks(css)) {
      if (!/\(hover: hover\)/.test(query) || !HIDES.test(body)) continue;
      if (!/not \(any-pointer: coarse\)/.test(query)) missing.push(`app/${file}:${line} @media ${query}`);
    }
  }
  assert.deepEqual(missing, [], "add `and (not (any-pointer: coarse))` to these queries");
});

// A finger has no hover: after a tap or the start of a scroll iOS keeps
// `:hover` on whatever was touched last, so an entry of a menu one only
// scrolled stayed grey. A rule that highlights under the pointer (colours,
// borders, shadow, underline) stands in a `(hover: hover)` block, also when
// it shares its selector with other states (`:is(:hover, :focus-visible)`);
// the press itself answers through data-pressing (components/touch-feedback.tsx).
// Tools that only appear (opacity, display) may use `:hover` by touch.
const HIGHLIGHT = /(?:^|;)\s*(?:background(?:-color)?|color|border(?:-(?:top|right|bottom|left))?(?:-color|-style)?|box-shadow|text-decoration(?:-color|-line)?|outline(?:-color)?|fill|stroke(?:-width)?)\s*:\s*(?!none\s*(?:;|$))/;
function selectorsOf(list: string) {
  const out = [""];
  let depth = 0;
  for (const c of list) {
    if (c === "(" || c === "[") depth++;
    if (c === ")" || c === "]") depth--;
    if (c === "," && !depth) out.push("");
    else out[out.length - 1] += c;
  }
  return out.map((s) => s.trim().replace(/\s+/g, " "));
}
const NOT = /:not\((?:[^()]|\([^()]*\))*\)/g;
test("a highlight under the pointer never applies by touch", () => {
  const found: string[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".css"))) {
    let css = readFileSync(join(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
    for (const { query, body } of mediaBlocks(css)) if (/hover/.test(query)) css = css.replace(body, body.replace(/[^\n]/g, " "));
    for (const rule of css.matchAll(/([^{}]*:hover[^{}]*)\{([^{}]*)\}/g)) {
      if (!HIGHLIGHT.test(rule[2])) continue;
      const all = selectorsOf(rule[1]);
      // `.selected, .selected:hover`: the look stays as it is under the pointer.
      const hovers = all.filter((s) => s.replace(NOT, "").includes(":hover") && !all.includes(s.replace(":hover", "")));
      if (hovers.length) found.push(`app/${file}:${css.slice(0, rule.index + rule[1].length).split("\n").length} ${hovers[0]}`);
    }
  }
  assert.deepEqual(found, [], "put these rules into `@media (hover: hover) { … }`");
});
