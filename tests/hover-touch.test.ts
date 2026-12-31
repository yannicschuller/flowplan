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

// A finger has no hover: after a tap the browser keeps `:hover` on whatever
// lies there now, so a row of the page that just opened looked chosen. A
// rule that only highlights under the pointer (colours, borders, shadow)
// stands in a `(hover: hover)` block; the press itself answers through
// data-pressing (components/touch-feedback.tsx).
const HIGHLIGHT = /^(?:background(?:-color)?|color|border(?:-(?:top|right|bottom|left))?-color|box-shadow|text-decoration(?:-color|-line)?|outline-color|fill|stroke)$/;
test("a highlight under the pointer never applies by touch", () => {
  const found: string[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".css"))) {
    let css = readFileSync(join(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
    for (const { query, body } of mediaBlocks(css)) if (/hover/.test(query)) css = css.replace(body, body.replace(/[^\n]/g, " "));
    for (const rule of css.matchAll(/([^{}]*:hover[^{}]*)\{([^{}]*)\}/g)) {
      const selectors = rule[1].split(/,(?![^(]*\))/).filter((s) => s.includes(":hover") && !/:(?:is|not)\([^)]*:hover/.test(s));
      const props = [...rule[2].matchAll(/(?:^|;)\s*([\w-]+)\s*:/g)].map((m) => m[1]);
      if (selectors.length && props.length && props.every((p) => HIGHLIGHT.test(p))) found.push(`app/${file}:${css.slice(0, rule.index + rule[1].length).split("\n").length} ${selectors[0].trim()}`);
    }
  }
  assert.deepEqual(found, [], "put these rules into `@media (hover: hover) { … }`");
});
