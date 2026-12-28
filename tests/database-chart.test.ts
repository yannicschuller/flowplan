import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  chartPoints,
  chartSchema,
  chartConfigError,
  defaultChart,
  type ChartConfig,
} from "../modules/database-model/database-chart";
import { queryRows } from "../modules/database-model/database";
import { view as viewSchema } from "../modules/databases/database-schema";
import type { Field, Row, View, Identity } from "../modules/shared/types";
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Open", "Done"] },
  { id: "amount", name: "Aufwand", type: "number" },
  { id: "date", name: "Termin", type: "date" },
  { id: "tags", name: "Tags", type: "multiselect" },
  { id: "double", name: "Doppelt", type: "formula", formula: "{Aufwand} * 2" },
];
const config: ChartConfig = {
  ...defaultChart(fields),
  aggregate: "sum",
  yField: "amount",
};
const view: View = {
  id: "chart",
  name: "Auswertung",
  type: "chart",
  chart: config,
  filters: [],
  sorts: [],
};
function row(id: string, cells: Row["cells"]): Row {
  return {
    id,
    page_id: "p",
    cells,
    position: 0,
    version: 1,
    created_at: "",
    updated_at: "",
    created_by: "",
    updated_by: "",
  };
}
const samples = [
  row("a", {
    title: "Alpha",
    status: "Open",
    amount: 0,
    tags: ["A", "B", "A"],
  }),
  row("b", { title: "Beta", status: "Open", amount: 10, tags: ["A"] }),
  row("c", { title: "Gamma", status: "Done", amount: -2, tags: [] }),
  row("d", { title: "Delta", status: "Done", amount: "" }),
];
test("chart aggregates preserve zero/negative values and ignore blanks, booleans, computation errors and non-finite results", () => {
  for (const [aggregate, expected] of [
    ["count", 2],
    ["sum", 10],
    ["average", 5],
    ["min", 0],
    ["max", 10],
  ] as const) {
    const points = chartPoints(samples, fields, {
      ...config,
      aggregate,
    });
    assert.equal(points.find((p) => p.label === "Open")!.value, expected);
    assert.equal(
      points.find((p) => p.label === "Done")!.value,
      aggregate === "count" ? 2 : -2,
    );
  }
  const bad = [
    null,
    "",
    " ",
    true,
    false,
    "#ACCESS!",
    "bad",
    Infinity,
    [5],
    {},
  ].map((amount, i) => row(String(i), { amount }));
  assert.equal(
    chartPoints(bad, fields, { ...config, xField: undefined })[0].value,
    null,
  );
  assert.equal(
    chartPoints([...bad, row("valid", { amount: "0" })], fields, {
      ...config,
      xField: undefined,
    })[0].value,
    0,
  );
  assert.equal(
    chartPoints(
      [row("x", { amount: 1e308 }), row("y", { amount: 1e308 })],
      fields,
      { ...config, xField: undefined },
    )[0].value,
    null,
  );
  assert.equal(
    chartPoints(
      [row("x", { amount: 1e308 }), row("y", { amount: 1e308 })],
      fields,
      { ...config, aggregate: "average", xField: undefined },
    )[0].value,
    1e308,
  );
});
test("group memberships are unique per row, typed, sorted and labeled without disclosing inaccessible relation IDs", () => {
  const result = chartPoints(samples, fields, {
    ...config,
    xField: "tags",
    aggregate: "count",
    order: "value_desc",
  });
  assert.deepEqual(
    result.map((p) => [p.label, p.value]),
    [
      ["A", 2],
      ["Ohne Wert", 2],
      ["B", 1],
    ],
  );
  assert.equal(
    chartPoints(samples, fields, {
      ...config,
      xField: "tags",
      includeEmpty: false,
    }).length,
    2,
  );
  const people: Field[] = [
    { id: "person", name: "Person", type: "person" },
    { id: "link", name: "Relation", type: "relation", relationPage: "target" },
    { id: "done", name: "Done", type: "checkbox" },
  ];
  const r = row("one", { person: ["u", "u"], link: ["hidden"], done: false });
  assert.equal(
    chartPoints(
      [r],
      people,
      { ...config, aggregate: "count", xField: "person" },
      {},
      [{ id: "u", name: "Ada" }],
    )[0].label,
    "Ada",
  );
  assert.equal(
    chartPoints([r], people, {
      ...config,
      aggregate: "count",
      xField: "link",
    })[0].label,
    "Nicht verfügbar",
  );
  assert.equal(
    chartPoints([r], people, {
      ...config,
      aggregate: "count",
      xField: "done",
    })[0].label,
    "Nicht abgehakt",
  );
});
test("date buckets use calendar dates and Monday weeks across years without normalizing invalid dates", () => {
  const dates = [
    "2025-12-31",
    "2026-01-01T23:00:00-05:00",
    "2026-01-05",
    "2026-02-30",
    "",
  ].map((date, i) => row(String(i), { date }));
  const cfg = { ...config, xField: "date", aggregate: "count" as const };
  assert.deepEqual(
    chartPoints(dates, fields, {
      ...cfg,
      dateBucket: "week",
      includeEmpty: false,
    }).map((p) => [p.label, p.value]),
    [
      ["Woche ab 2025-12-29", 2],
      ["Woche ab 2026-01-05", 1],
    ],
  );
  assert.deepEqual(
    chartPoints(dates, fields, { ...cfg, dateBucket: "month" }).map((p) => [
      p.label,
      p.value,
    ]),
    [
      ["2025-12", 1],
      ["2026-01", 2],
      ["Ohne Wert", 2],
    ],
  );
});
test("charts consume common search/filter/computed results and diagnose removed fields; configuration is validated", () => {
  const narrowed = {
    ...view,
    filters: [{ field: "status", op: "eq" as const, value: "Open" }],
  };
  const selected = queryRows(samples, fields, narrowed, "Beta");
  assert.equal(selected.length, 1);
  assert.equal(chartPoints(selected, fields, config)[0].value, 10);
  assert.equal(
    chartPoints(selected, fields, { ...config, yField: "double" })[0].value,
    20,
  );
  assert.match(
    chartConfigError({ ...config, yField: "missing" }, fields)!,
    /Mess|Zahl/,
  );
  assert.match(
    chartConfigError({ ...config, xField: "missing" }, fields)!,
    /fehlt/,
  );
  assert.deepEqual(
    chartPoints(samples, fields, { ...config, xField: "missing" }),
    [],
  );
  assert.equal(
    chartSchema.safeParse({ ...config, kind: "fake" }).success,
    false,
  );
  assert.equal(
    chartSchema.safeParse({ ...config, showValues: "true" }).success,
    false,
  );
  assert.deepEqual(viewSchema.parse(view), view);
});

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-chart-"));
const { id, run, one } = await import("../modules/platform/db");
const { command, database, rows, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { exportArchive, importArchive } = await import("../modules/import-export/archive");
async function user(name: string): Promise<Identity> {
  const uid = id();
  await run(
    "INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)",
    uid,
    uid,
    name,
    `${name}@test.invalid`,
  );
  return {
    id: uid,
    name,
    email: `${name}@test.invalid`,
    groups: [],
    isAdmin: false,
    disabled: 0,
    created_at: "",
  };
}
const owner = await user("owner"),
  viewer = await user("viewer"),
  wid = await createWorkspace(owner.id, "Charts"),
  boot = await bootstrap(owner, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const act = async <Input extends { action: string }>(body: Input, as = owner): Promise<any> =>
  await command(as, body);
async function fixture() {
  const page = createdResult(await act({
    action: "page.create",
    workspaceId: wid,
    spaceId: boot.spaces[0].id,
    kind: "database",
    title: "Chart source",
  })).id;
  await act({
    action: "database.update",
    pageId: page,
    version: (await database(page)).version,
    fields,
    views: [view],
  });
  for (const r of samples)
    await act({ action: "row.create", pageId: page, cells: r.cells });
  return page;
}
test("chart configuration persists with version, role and lock guards; rejected saves do not mutate schema", async () => {
  const page = await fixture(),
    d = await database(page);
  const update = {
    action: "database.update",
    pageId: page,
    version: d.version,
    fields,
    views: [{ ...view, chart: { ...config, kind: "donut" } }],
  };
  await assert.rejects(async () => await act(update, viewer), /Berechtigung/);
  await assert.rejects(
    async () => await act({ ...update, version: d.version - 1 }),
    /zwischenzeitlich/,
  );
  await assert.rejects(async () =>
    await act({
      ...update,
      views: [{ ...view, chart: { ...config, aggregate: "sql" } }],
    }),
  );
  assert.deepEqual(await database(page), d);
  await act(update);
  assert.equal((await database(page)).views[0].chart?.kind, "donut");
  await act({ action: "page.update", pageId: page, patch: { locked: true } });
  await assert.rejects(
    async () => await act({ ...update, version: (await database(page)).version }),
    /schreibgeschützt/,
  );
});
test("chart configuration and results survive duplication, templates, JSON/ZIP and restored snapshots", async () => {
  const page = await fixture();
  const check = async (target: string) => {
    const d = await database(target);
    assert.deepEqual(d.views[0].chart, config);
    assert.deepEqual(
      chartPoints(
        queryRows(await rows(target), d.fields, d.views[0]),
        d.fields,
        d.views[0].chart!,
      ).map((p) => [p.label, p.value]),
      [
        ["Done", -2],
        ["Open", 10],
      ],
    );
  };
  await act({ action: "page.snapshot", pageId: page });
  await check((await act({ action: "page.duplicate", pageId: page })).id);
  const template = (await act({
    action: "template.save",
    pageId: page,
    name: "Chart template",
  })).id;
  await check(
    (await act({
      action: "page.create",
      workspaceId: wid,
      spaceId: boot.spaces[0].id,
      title: "Chart instance",
      templateId: template,
    })).id,
  );
  await check(
    (await act({
      action: "workspace.import",
      workspaceId: wid,
      spaceId: boot.spaces[0].id,
      backup: {
        format: "flowplan-1",
        pages: [
          {
            id: page,
            parent_id: null,
            title: "Chart JSON",
            kind: "database",
            data: { database: await database(page), rows: await rows(page) },
          },
        ],
      },
    })).pageIds[page],
  );
  const dest = await createWorkspace(owner.id, "Chart restore"),
    imported = await importArchive(
      owner,
      dest,
      await exportArchive(owner, wid),
    ),
    restored = imported.pageIds[page];
  await check(restored);
  const snapshot = (await one<{ id: string }>(
    "SELECT id FROM snapshots WHERE page_id=?",
    restored,
  ))!.id;
  await act({
    action: "database.update",
    pageId: restored,
    version: (await database(restored)).version,
    fields,
    views: [{ ...view, chart: { ...config, kind: "line" } }],
  });
  await act({ action: "snapshot.restore", pageId: restored, snapshotId: snapshot });
  await check(restored);
});

test("data series split groups, merge long tails, keep multi-values per series and validate configuration", async () => {
  const { chartSeries, canStack, MAX_SERIES, OTHER_SERIES } =
    await import("../modules/database-model/database-chart");
  const rows = [
    row("a", { status: "Open", tags: ["X", "Y"], amount: 2 }),
    row("b", { status: "Open", tags: ["X"], amount: 3 }),
    row("c", { status: "Done", tags: [], amount: 5 }),
  ];
  const cfg: ChartConfig = {
    ...config,
    xField: "status",
    seriesField: "tags",
    aggregate: "sum",
  };
  const points = chartPoints(rows, fields, cfg);
  const { series, values } = chartSeries(points, fields, cfg);
  assert.deepEqual(
    series.map((s) => s.label),
    ["Ohne Wert", "X", "Y"],
  );
  const open = values.get('"Open"')!;
  assert.equal(open.get('"X"')!.value, 5);
  assert.equal(open.get('"Y"')!.value, 2);
  assert.equal(open.get("empty")!.value, null);
  assert.deepEqual(
    values
      .get('"Done"')!
      .get("empty")!
      .rows.map((r) => r.id),
    ["c"],
  );
  // Counts show zero instead of an empty value.
  const counts = chartSeries(
    chartPoints(rows, fields, { ...cfg, aggregate: "count" }),
    fields,
    { ...cfg, aggregate: "count" },
  );
  assert.equal(counts.values.get('"Done"')!.get('"X"')!.value, 0);
  assert.equal(canStack({ ...cfg, aggregate: "average" }), false);
  assert.equal(canStack(cfg), true);

  // More series than colors merge into "Weitere".
  const many = Array.from({ length: 20 }, (_, i) =>
    row(`m${i}`, { status: "Open", tags: [`T${String(i).padStart(2, "0")}`] }),
  );
  const big = chartSeries(
    chartPoints(many, fields, { ...cfg, aggregate: "count" }),
    fields,
    { ...cfg, aggregate: "count" },
  );
  assert.equal(big.series.length, MAX_SERIES);
  assert.equal(big.series.at(-1)!.key, OTHER_SERIES);
  assert.equal(
    big.values.get('"Open"')!.get(OTHER_SERIES)!.value,
    20 - (MAX_SERIES - 1),
  );

  assert.match(
    chartConfigError({ ...cfg, seriesField: "status" }, fields) || "",
    /Datenreihen/,
  );
  assert.match(
    chartConfigError({ ...cfg, seriesField: "missing" }, fields) || "",
    /Datenreihen/,
  );
  assert.deepEqual(
    chartSeries(points, fields, { ...cfg, seriesField: undefined }).series,
    [],
  );
  // Older configurations without series options stay valid.
  assert.equal(chartSchema.safeParse(defaultChart(fields)).success, true);
  assert.equal(
    chartSchema.safeParse({ ...cfg, seriesMode: "stacked", showLegend: false })
      .success,
    true,
  );
  assert.equal(
    chartSchema.safeParse({ ...cfg, seriesMode: "pie" }).success,
    false,
  );
});

test("chart style options validate palettes and grid visibility", () => {
  assert.equal(
    chartSchema.safeParse({ ...config, palette: "cool", showGrid: false })
      .success,
    true,
  );
  assert.equal(
    chartSchema.safeParse({ ...config, palette: "neon" }).success,
    false,
  );
});

test("fixed value ranges and axis titles validate and clip to the plot", async () => {
  const { chartDomain, chartSchema } = await import("../modules/database-model/database-chart");
  const base = {
    kind: "bar" as const,
    aggregate: "count" as const,
    dateBucket: "month" as const,
    order: "label_asc" as const,
    includeEmpty: true,
    showValues: true,
  };
  const parsed = chartSchema.parse({
    ...base,
    groupAxisLabel: "Monat",
    valueAxisLabel: "Umsatz",
    valueMin: 10,
    valueMax: 50,
  });
  assert.equal(parsed.valueAxisLabel, "Umsatz");
  assert.throws(() =>
    chartSchema.parse({ ...base, valueAxisLabel: "x".repeat(81) }),
  );
  assert.throws(() => chartSchema.parse({ ...base, valueMin: Infinity }));
  const fixed = chartDomain([20, 40], parsed);
  assert.ok(Math.abs(fixed.scale(10) - 0) < 1e-9);
  assert.ok(Math.abs(fixed.scale(50) - 1) < 1e-9);
  assert.ok(Math.abs(fixed.scale(30) - 0.5) < 1e-9);
  // Values outside the range stay inside the plot.
  assert.ok(Math.abs(fixed.scale(0) - 0) < 1e-9);
  assert.ok(Math.abs(fixed.scale(80) - 1) < 1e-9);
  // Automatic range includes zero; invalid bounds fall back to it.
  const auto = chartDomain([20, 40], { ...parsed, valueMin: 60, valueMax: 50 });
  assert.ok(Math.abs(auto.scale(0) - 0) < 1e-9);
  assert.ok(Math.abs(auto.scale(40) - 1) < 1e-9);
  const onlyMax = chartDomain([20, 40], {
    ...parsed,
    valueMin: undefined,
    valueMax: 100,
  });
  assert.ok(Math.abs(onlyMax.scale(50) - 0.5) < 1e-9);
  const negative = chartDomain([-10, 10], {
    ...parsed,
    valueMin: undefined,
    valueMax: undefined,
  });
  assert.ok(Math.abs(negative.scale(0) - 0.5) < 1e-9);
});

// #1609: counting records, the value axis has whole steps only.
test("an axis that counts records has whole steps and ends on one", async () => {
  const { chartDomain } = await import("../modules/database-model/database-chart");
  const count = { kind: "bar", aggregate: "count", dateBucket: "month", order: "label_asc", includeEmpty: true, showValues: true } as ChartConfig;
  const ticks = (values: number[], config = count) => chartDomain(values, config).ticks;
  assert.deepEqual(ticks([7, 2]), [0, 2, 4, 6, 8]);
  assert.deepEqual(ticks([1]), [0, 1]);
  assert.deepEqual(ticks([3]), [0, 1, 2, 3]);
  assert.deepEqual(ticks([0]), [0, 1]);
  assert.deepEqual(ticks([21]), [0, 10, 20, 30]);
  for (let max = 1; max <= 300; max++) {
    const domain = chartDomain([max], count);
    assert.ok(domain.ticks.every(Number.isInteger), String(max));
    assert.ok(domain.ticks.length >= 2 && domain.ticks.length <= 6, String(max));
    // The last line is the top of the plot, and no bar is taller.
    assert.ok(domain.ticks.at(-1)! >= max);
    assert.ok(Math.abs(domain.scale(domain.ticks.at(-1)!) - 1) < 1e-9);
  }
  // A range set by hand stays, with whole steps in it.
  assert.deepEqual(ticks([3], { ...count, valueMax: 7 }), [0, 2, 4, 6]);
  // Sums and averages: round steps, and the axis ends on one (#1813).
  const sum = { ...count, aggregate: "sum" } as ChartConfig;
  assert.deepEqual(ticks([7], sum), [0, 2, 4, 6, 8]);
  assert.deepEqual(ticks([2299], sum), [0, 500, 1000, 1500, 2000, 2500]);
  assert.deepEqual(ticks([0.3], sum), [0, 0.1, 0.2, 0.3]);
  assert.deepEqual(ticks([-120, 260], sum), [-200, -100, 0, 100, 200, 300]);
  assert.deepEqual(ticks([2299], { ...sum, valueMin: 1500, valueMax: 2400 }), [1600, 1800, 2000, 2200, 2400]);
  for (const max of [1e-9, 0.07, 1, 33.3, 999, 1e6 + 1, 8.4e15, 1e308]) {
    const domain = chartDomain([max], sum);
    assert.ok(domain.ticks.every(Number.isFinite) && domain.ticks.length >= 2 && domain.ticks.length <= 7, String(max));
    assert.ok(domain.ticks.at(-1)! >= max * (1 - 1e-9), String(max));
  }
});

// #1813: dates and numbers as the property and the reader's language write them.
test("a chart writes dates and numbers in the property's format", async () => {
  const { chartDateLabel, chartNumberText } = await import("../modules/database-model/database-chart");
  const day: Field = { id: "date", name: "Termin", type: "date" };
  const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");
  assert.equal(chartDateLabel('"2024-01"', "2024-01", day, "month"), "Jan. 2024");
  assert.equal(chartDateLabel('"2024-01"', "2024-01", day, "month", undefined, "en-US"), "Jan 2024");
  assert.equal(chartDateLabel('"2024"', "2024", day, "year"), "2024");
  assert.equal(chartDateLabel('"2024-01-08"', "Woche ab 2024-01-08", { ...day, format: "eu" }, "week"), "Woche ab 2024-01-08");
  assert.equal(chartDateLabel('"2024-01-08"', "2024-01-08", { ...day, format: "iso" }, "day"), "2024-01-08");
  assert.equal(chartDateLabel("empty", "Ohne Wert", day, "month"), "Ohne Wert");
  assert.equal(chartDateLabel('"2024-01"', "2024-01", { id: "t", name: "T", type: "text" }, "month"), "2024-01");
  const money: Field[] = [{ id: "a", name: "A", type: "number", format: "eur" }, { id: "n", name: "N", type: "number" }];
  assert.equal(plain(chartNumberText(2254.4, "sum", "a", money)), "2.254,40 €");
  assert.equal(plain(chartNumberText(3000, "sum", "a", money, true)), "3.000 €");
  assert.equal(chartNumberText(2254.4, "sum", "n", money), "2.254,4");
  assert.equal(chartNumberText(3, "count", "a", money), "3");
  assert.equal(chartNumberText(null, "sum", "a", money), "–");
});
