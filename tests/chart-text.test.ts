import test from "node:test";
import assert from "node:assert/strict";
import { chartTextWidth, fitChartText, shownLabels, widestText } from "../modules/ui/chart-text";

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
