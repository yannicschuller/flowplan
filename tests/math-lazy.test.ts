// KaTeX loads with the first formula (lib/math-render-lazy.ts): until then
// the source shows, then the rendered formula – unless the element shows
// another formula by then.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

const styles: string[] = [];
registerHooks({
  load: (url, context, next) => {
    if (!/\.css(\?|$)/.test(url)) return next(url, context);
    styles.push(url);
    return { format: "module", source: "", shortCircuit: true };
  },
});
const { loadMath, mathLoaded, renderMathInto } = await import("../lib/math-render-lazy");

const element = (math: string) => ({ dataset: { math } as Record<string, string>, innerHTML: "", textContent: "" }) as unknown as HTMLElement;

test("a formula shows its source until KaTeX is there, then the rendered formula", async () => {
  assert.equal(mathLoaded(), null);
  assert.deepEqual(styles, []);
  const shown = element("x^2");
  renderMathInto(shown, "x^2", true);
  assert.equal(shown.textContent, "x^2");
  // Replaced meanwhile: the later formula stays.
  const replaced = element("y");
  renderMathInto(replaced, "x", true);
  await loadMath();
  assert.match(shown.innerHTML, /katex/);
  // Its styles came along, and are on no page without a formula.
  assert.match(styles.join(), /katex\.min\.css/);
  assert.doesNotMatch(readFileSync("app/layout.tsx", "utf8"), /katex/);
  // Server code reads formulas too and has no use for a style sheet.
  assert.doesNotMatch(readFileSync("lib/math-dollars.ts", "utf8"), /from "\.\/math-render/);
  assert.equal(replaced.innerHTML, "");
  // Loaded: at once.
  const now = element("a");
  renderMathInto(now, "a", false);
  assert.match(now.innerHTML, /katex-display/);
});
