import { test } from "node:test";
import assert from "node:assert/strict";
import { describeElement } from "../lib/tap-debug";

// "#debug-taps" (lib/tap-debug.ts): the elements under a tap, told apart.
const el = (tag: string, id: string, className: string, label: string | null) =>
  ({ tagName: tag, id, className, getAttribute: (n: string) => (n === "aria-label" ? label : null) }) as unknown as Element;

test("an element is shown by tag, id, its first classes and its label", () => {
  assert.equal(describeElement(el("BUTTON", "", "icon-button history-button extra more", "Zurück")), 'button.icon-button.history-button.extra "Zurück"');
  assert.equal(describeElement(el("DIV", "main", "", null)), "div#main");
  // SVG elements have an SVGAnimatedString as className.
  assert.equal(describeElement(el("path", "", { baseVal: "x" } as unknown as string, null)), "path");
  assert.equal(describeElement(null), "–");
});
