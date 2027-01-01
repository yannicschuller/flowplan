// Number fields (components/number-field.tsx): the text stays as typed, the
// value is checked once the field is left (lib/number-field.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fitNumber, fitsRange, settledNumber, typedNumber } from "../lib/number-field";

test("the value of a left field: within the range, whole unless decimals are allowed", () => {
  const minutes = { min: 5, max: 120 };
  assert.equal(settledNumber("45", 30, 30, minutes), 45);
  assert.equal(settledNumber("4", 30, 30, minutes), 5);
  assert.equal(settledNumber("700", 30, 30, minutes), 120);
  assert.equal(settledNumber("12.6", 30, 30, minutes), 13);
  assert.equal(settledNumber("0.85", 1, 1, { min: 0, max: 1, whole: false }), 0.85);
  assert.equal(settledNumber("-3", 0, 0, {}), -3);
});

test("an empty field takes what the field says, a text that is no number the value before", () => {
  assert.equal(settledNumber("", 30, 30, { min: 5 }), 30);
  assert.equal(settledNumber(" ", 30, null, { min: 5 }), null);
  assert.equal(settledNumber("", 30, 0, { min: 0 }), 0);
  assert.equal(settledNumber("1e", 30, null, { min: 5 }), 30);
  assert.equal(typedNumber("-"), null);
  assert.equal(typedNumber("1e999"), null);
});

test("while typing only a number that can stay as it is counts", () => {
  assert.equal(fitsRange(4, { min: 5 }), false);
  assert.equal(fitsRange(45, { min: 5 }), true);
  assert.equal(fitsRange(4.5, { min: 1 }), false);
  assert.equal(fitsRange(4.5, { min: 1, whole: false }), true);
  assert.equal(fitNumber(4.5, {}), 5);
});

// A number input whose value is corrected on every key cannot be typed in:
// "4" on the way to "45" became 5, then "55".
test("no number field corrects its value while somebody types", () => {
  const found: string[] = [];
  for (const file of readdirSync(new URL("../components", import.meta.url), { recursive: true }) as string[]) {
    if (!file.endsWith(".tsx")) continue;
    const text = readFileSync(new URL(`../components/${file}`, import.meta.url), "utf8");
    for (const m of text.matchAll(/<input\b[^<]*?type="number"[\s\S]*?onChange=\{([\s\S]*?)\}\s*(?:\/>|\n\s*[a-zA-Z-]+=|[a-zA-Z-]+=)/g))
      if (/Math\.(min|max|round)|\|\| \d/.test(m[1])) found.push(`${file}:${text.slice(0, m.index).split("\n").length}`);
  }
  assert.deepEqual(found, [], "use NumberInput (components/number-field.tsx)");
});
