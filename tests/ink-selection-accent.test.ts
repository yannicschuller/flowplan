// The notebook's selection chrome takes the accent, as the whiteboard's
// (#729): lasso, selection frame, handles, the text box being typed, the
// frames of pictures and shapes. The selection bar stays dark on purpose
// (DESIGN.md, "Auswahl auf Zeichenflächen").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync("app/globals.css", "utf8");
const SELECTORS = [
  ".ink-lasso",
  ".ink-selection rect",
  ".ink-handle",
  ".ink-rotate-stem",
  ".ink-handle-rotate",
  ".ink-text-input",
  ".ink-image-frame",
  ".ink-image-whole",
  ".ink-shape-outline",
  ".ink-shape-stem",
];
// Every block whose selector list names `selector` exactly.
function blocks(selector: string) {
  const found: string[] = [];
  const rule = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = rule.exec(css); m; m = rule.exec(css)) {
    const names = m[1].replace(/\/\*[\s\S]*?\*\//g, "").split(",").map((s) => s.trim());
    if (names.includes(selector)) found.push(m[2]);
  }
  return found;
}

test("the ink selection chrome uses the accent token, not a fixed blue", () => {
  for (const selector of SELECTORS) {
    const list = blocks(selector);
    assert.ok(list.length, `${selector} has a rule`);
    for (const body of list) assert.doesNotMatch(body, /#1c7ed6/i, `${selector} uses var(--blue)`);
  }
  assert.match(blocks(".ink-lasso").join(""), /var\(--blue\)/);
});

test("the selection bar stays dark in both themes, documented as the exception", () => {
  assert.match(blocks(".ink-selection-bar").join(""), /background: var\(--bar-dark\)/);
  assert.match(readFileSync("DESIGN.md", "utf8"), /\.ink-selection-bar/);
});
