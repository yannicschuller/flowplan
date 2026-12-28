import test from "node:test";
import assert from "node:assert/strict";
import { barLayout, chartTextWidth, fitChartText, fittedWidth, labelEvery, shownLabels, widestText } from "../modules/ui/chart-text";
import { chartCsvRows } from "../modules/database-model/database-chart";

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

test("a bar chart fits a phone and a small tile, with every amount whole or none", () => {
  const months = ["Jan. 2017", "Sept. 2019"], amounts = ["1.000,00 €", "5.534,53 €"];
  for (const room of [200, 240, 300, 520]) {
    const bars = barLayout(room, months, amounts);
    assert.equal(bars.width, room);
    assert.ok(bars.extent >= 40, `${room}`);
    if (bars.written) assert.ok(bars.left + bars.extent + widestText(amounts) + 5 <= room, `${room}`);
  }
  assert.equal(barLayout(240, months, amounts).written, true);
  // Numbers on both sides, and long names in a small tile: not written.
  assert.equal(barLayout(220, ["Eine lange Bezeichnung"], ["12.345.678,00 €"], false, ["-1.000,00 €"]).written, false);
  const wide = barLayout(900, months, amounts);
  assert.deepEqual([wide.width, wide.left, wide.written], [720, 165, true]);
});

test("the CSV of a chart has no digits of binary fractions", () => {
  const point = { key: "a", label: "A", value: 764.8919999999999, rows: [] } as unknown as Parameters<typeof chartCsvRows>[0][number];
  const values = new Map([["a", new Map([["s", { value: 0.1 + 0.2, rows: [] }]])]]) as unknown as Parameters<typeof chartCsvRows>[2];
  const series = [{ key: "s", label: "S" }] as unknown as Parameters<typeof chartCsvRows>[1];
  assert.deepEqual(chartCsvRows([point], series, values, { withSeries: true, measured: false }, (_de, en) => en), [{ Group: "A", S: 0.3, Total: 764.892, Records: 0 }]);
});
