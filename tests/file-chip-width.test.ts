// A file's chip in a table cell (app/globals.css, modules/screens/ui/database-view.tsx,
// #927): it stays inside the cell's content box and its name carries the
// ellipsis. Up to 160 px wide, the chip stuck out of the default 180 px
// column (156 px of content between 12 px of padding): the column clipped it
// and the cell's own "…" sat at its edge – the table looked cut off on the
// right. On the chip (a flex container) text-overflow did nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { utilityStyles } from "./helpers/tailwind";
import { readFileSync } from "node:fs";
import { OTHER_COLUMN } from "../modules/databases/column-widths";

const css = readFileSync("app/globals.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const rule = (selector: string) => {
  const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, s]) => s.trim() === selector).map(([, , body]) => body);
  assert.ok(found.length >= 1, `a rule for ${selector}`);
  return Object.fromEntries(
    found[0]
      .split(";")
      .map((line) => line.split(":").map((part) => part.trim()))
      .filter(([name, value]) => name && value)
      .map(([name, value]): [string, string] => [name, value]),
  );
};

const view = readFileSync("modules/screens/ui/database-view.tsx", "utf8");
const chips = [...view.matchAll(/<(?:span|a) key=\{url\} className="(file-chip [^"]+)"/g)];
const labels = [...view.matchAll(/<span className="(file-chip-name [^"]+)">\{fileLabel\(url, names\)\}<\/span>/g)];
const compiled = utilityStyles([...chips, ...labels].map((match) => match[1]));

test("the chip is never wider than its cell (#927)", async () => {
  const cellPadding = Number(rule(".data-table td").padding.split(/\s+/)[1].replace("px", ""));
  // The bug: 160 px of chip in OTHER_COLUMN - 2 × padding = 156 px of cell.
  assert.ok(OTHER_COLUMN - 2 * cellPadding < 160);
  assert.equal(rule(".file-cell")["max-width"], "100%");
  const chip = rule(".file-chip");
  assert.equal(chip["max-width"], "min(160px, 100%)");
  assert.equal(chips.length, 2);
  for (const style of (await compiled).slice(0, chips.length)) {
    assert.match(style["min-width"], /^0(?:px)?$/);
    assert.equal(style.overflow, "hidden");
    assert.equal(style["text-overflow"], undefined);
  }
  // "Fit width to content" (#796) still measures the chips at their own width.
  assert.equal(rule(".column-fitting .file-cell")["max-width"], "none");
  assert.equal(rule(".column-fitting .file-chip")["max-width"], "160px");
});

test("the name carries the ellipsis, not the chip (#927)", async () => {
  assert.equal(rule(".file-chip")["text-overflow"], undefined);
  assert.equal(labels.length, 2);
  for (const style of (await compiled).slice(chips.length)) {
    assert.equal(style["text-overflow"], "ellipsis");
    assert.equal(style.overflow, "hidden");
    assert.match(style["min-width"], /^0(?:px)?$/);
  }
  assert.equal(rule(".file-chip img").flex, "none");
});
