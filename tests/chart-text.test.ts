import test from "node:test";
import assert from "node:assert/strict";
import { chartTextWidth, fitChartText, fittedWidth, labelEvery, shownLabels, widestText } from "../lib/chart-text";

test("longer numbers need more room", () => {
  assert.ok(chartTextWidth("300.000") > chartTextWidth("1000"));
  assert.ok(chartTextWidth("1.000.000.000") > 70);
  assert.equal(widestText(["0", "300.000"]), chartTextWidth("300.000"));
  assert.equal(widestText([]), 0);
});

test("a label is cut to its room", () => {
  assert.equal(fitChartText("Kurz", 100), "Kurz");
  const cut = fitChartText("Eine sehr lange Beschriftung", 90);
  assert.ok(cut.endsWith("…") && chartTextWidth(cut) <= 90, cut);
});

test("the same label is not shown twice in a row", () => {
  assert.deepEqual(shownLabels(["12.", "12.", "12.", "13.", "14."], 1), [0, 3, 4]);
  assert.deepEqual(shownLabels(["12.", "12.", "12.", "12.", "13.", "14.", "15."], 3), [0, 6]);
  assert.deepEqual(shownLabels([], 1), []);
});

test("a chart is as wide as its box, not wider, until its columns get too narrow (#1813)", () => {
  assert.equal(fittedWidth(900, 650, 3, 8, 105), 650);
  assert.equal(fittedWidth(700, 34 * 85 + 110, 34, 8, 105), 700);
  assert.equal(fittedWidth(300, 100 * 85 + 110, 100, 0, 105), 300);
  assert.equal(fittedWidth(300, 100 * 85 + 110, 100, 8, 105), 905);
  assert.equal(fittedWidth(undefined, 3000, 34, 8, 105), 3000);
  assert.deepEqual([labelEvery(85, 28), labelEvery(17, 28), labelEvery(4, 28)], [1, 2, 7]);
});
