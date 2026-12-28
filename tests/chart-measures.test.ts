import { test } from "node:test";
import assert from "node:assert/strict";
import { chartConfigError, chartPoints, chartSeries, canStack, drawnPoints, readableChart, type ChartConfig } from "../modules/database-model/database-chart";
import { publicLayout } from "../modules/publishing/ui/public-views";
import { ensureCatalog } from "../modules/i18n/i18n-catalogs-server";
import { translate } from "../modules/i18n/i18n";
import type { Field, Row, View } from "../modules/shared/types";

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "month", name: "Monat", type: "select", options: ["Jan", "Feb"] },
  { id: "revenue", name: "Umsatz", type: "number" },
  { id: "cost", name: "Kosten", type: "number" },
  { id: "team", name: "Team", type: "select", options: ["A", "B"] },
];
const row = (id: string, cells: Row["cells"]): Row => ({
  id, page_id: "p", cells, position: 0, version: 1, created_at: "", updated_at: "", created_by: "", updated_by: "",
});
const rows = [
  row("1", { title: "a", month: "Jan", revenue: 100, cost: 40 }),
  row("2", { title: "b", month: "Jan", revenue: 50, cost: 10 }),
  row("3", { title: "c", month: "Feb", revenue: 70, cost: 90 }),
];
const base: ChartConfig = {
  kind: "bar",
  xField: "month",
  yField: "revenue",
  aggregate: "sum",
  dateBucket: "month",
  order: "label_asc",
  includeEmpty: false,
  showValues: true,
};

test("further values become series next to the main value", () => {
  const config: ChartConfig = { ...base, measures: [{ field: "cost", aggregate: "sum" }, { field: "cost", aggregate: "max" }] };
  assert.equal(chartConfigError(config, fields), null);
  const points = chartPoints(rows, fields, config);
  const { series, values } = chartSeries(points, fields, config);
  assert.deepEqual(series.map((s) => s.label), ["Summe von Umsatz", "Summe von Kosten", "Maximum von Kosten"]);
  const feb = points.find((p) => p.label === "Feb")!.key;
  const jan = points.find((p) => p.label === "Jan")!.key;
  assert.equal(values.get(jan)!.get("m0")!.value, 150);
  assert.equal(values.get(jan)!.get("m1")!.value, 50);
  assert.equal(values.get(jan)!.get("m2")!.value, 40);
  assert.equal(values.get(feb)!.get("m1")!.value, 90);
  // Different measures are never stacked into one bar.
  assert.equal(canStack(config), false);
});

test("further values need numbers and exclude series by a property", () => {
  assert.match(String(chartConfigError({ ...base, measures: [{ field: "team", aggregate: "sum" }] }, fields)), /Zahl/);
  assert.match(
    String(chartConfigError({ ...base, seriesField: "team", measures: [{ field: "cost", aggregate: "sum" }] }, fields)),
    /nicht kombinieren/,
  );
});

test("feeds and charts with further values can be published when their properties are public", () => {
  const view = (patch: Partial<View>): View => ({ id: "v", name: "v", type: "table", filters: [], sorts: [], ...patch });
  assert.equal(publicLayout(view({ type: "feed" }), fields), true);
  const chart = view({ type: "chart", chart: { ...base, measures: [{ field: "cost", aggregate: "sum" }] } });
  assert.equal(publicLayout(chart, fields), true);
});

// #1804: the texts a chart writes itself were German in every language.
test("generated labels follow the reader's language, property names stay", async () => {
  await ensureCatalog("fr");
  const fr = translate("fr"), en = translate("en");
  const config: ChartConfig = { ...base, includeEmpty: true, measures: [{ field: "cost", aggregate: "average" }] };
  const labels = (t: typeof fr) => chartSeries(chartPoints(rows, fields, config, {}, [], t), fields, config, {}, [], t).series.map((s) => s.label);
  assert.deepEqual(labels(fr), ["Somme de Umsatz", "Moyenne de Kosten"]);
  assert.deepEqual(labels(en), ["Sum of Umsatz", "Average of Kosten"]);
  // The names from the report: of several words.
  const named = fields.map((f) => (f.id === "cost" ? { ...f, name: "Budget prévisionnel figé" } : f.name === "Umsatz" ? { ...f, name: "Salaire du mois" } : f));
  assert.deepEqual(chartSeries(chartPoints(rows, named, config, {}, [], fr), named, config, {}, [], fr).series.map((s) => s.label), ["Somme de Salaire du mois", "Moyenne de Budget prévisionnel figé"]);

  const more: Field[] = [...fields, { id: "done", name: "Fertig", type: "checkbox" }, { id: "day", name: "Tag", type: "date" }];
  const data = [row("1", { done: true, day: "2026-12-23" }), row("2", { done: false })];
  const groups = (xField: string | undefined, t: typeof fr) =>
    chartPoints(data, more, { ...base, aggregate: "count", yField: undefined, xField, includeEmpty: true, dateBucket: "week" }, {}, [], t).map((p) => p.label).sort();
  assert.deepEqual(groups("done", fr), ["Coché", "Non coché"]);
  assert.deepEqual(groups("day", fr), ["Sans valeur", "Semaine du 2026-12-21"]);
  assert.deepEqual(groups(undefined, fr), ["Tous les enregistrements"]);
  assert.deepEqual(groups("done", en), ["Checked", "Not checked"]);
});

test("a further value of a property that is not there is left out, the rest is drawn", () => {
  const config: ChartConfig = { ...base, measures: [{ field: "hidden", aggregate: "sum" }, { field: "cost", aggregate: "sum" }] };
  const shown = readableChart(config, fields);
  assert.equal(chartConfigError(shown, fields), null);
  assert.deepEqual(chartSeries(chartPoints(rows, fields, shown), fields, shown).series.map((s) => s.label), ["Summe von Umsatz", "Summe von Kosten"]);
  assert.equal(readableChart({ ...base, measures: [{ field: "hidden", aggregate: "sum" }] }, fields).measures, undefined);
  // The stored chart is not touched.
  assert.equal(config.measures!.length, 2);
});

test("of a long time series the newest periods are drawn, of other groups the first", () => {
  const months = Array.from({ length: 120 }, (_, i) => i);
  assert.deepEqual([drawnPoints(months, base, true)[0], drawnPoints(months, base, true).at(-1)], [20, 119]);
  assert.equal(drawnPoints(months, base, false)[0], 0);
  assert.equal(drawnPoints(months.toReversed(), { order: "label_desc" }, true)[0], 119);
  assert.equal(drawnPoints(months, { order: "value_desc" }, true)[0], 0);
});
