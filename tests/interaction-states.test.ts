// One look for the states of every control (#1354, DESIGN.md "Zustände"):
// the keyboard focus is a 2 px ring in the accent, never the faint field
// colours (--focus-border, --focus-ring) that hardly show on a button; a
// disabled control dims to --disabled-opacity. A control drawn as a field
// (its border turns --focus-border) keeps the field's glow.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const sheets = readdirSync("app")
  .filter((name) => name.endsWith(".css"))
  .map((name) => ({ name, css: readFileSync(`app/${name}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "") }));

// Every rule as selector and body (nested @media bodies included).
function rules(css: string) {
  const found: { selector: string; body: string }[] = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) found.push({ selector: m[1].trim(), body: m[2] });
  return found;
}

test("a focus ring is drawn in the accent, not in the colours of a field's focus", () => {
  const faint: string[] = [];
  for (const { name, css } of sheets)
    for (const { selector, body } of rules(css))
      if (/:focus-visible/.test(selector) && !/border-color: var\(--focus-border\)/.test(body) && /(outline|box-shadow):[^;]*var\(--focus-(border|ring)\b/.test(body))
        faint.push(`${name}: ${selector}`);
  assert.deepEqual(faint, []);
});

test("the token every disabled control dims to", () => {
  const globals = readFileSync("app/globals.css", "utf8");
  assert.match(globals, /--disabled-opacity: 0\.45;/);
  assert.match(globals, /button:disabled \{\s*opacity: var\(--disabled-opacity\);\s*cursor: not-allowed;/);
});
