import { test } from "node:test";
import { createdResult } from "./helpers/created-result";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  columnSummary,
  calculationOptions,
  columnCalculations,
  summaryText,
  validateCalculations,
  calculationsSchema,
  calculationFor,
} from "../modules/databases/database-summary";
import { view as viewSchema } from "../modules/databases/database-schema";
import { computedCells, queryRows } from "../modules/database-model/database";
import { databaseGroups } from "../modules/database-model/database-groups";
import { availableLinkedViews } from "../modules/databases/linked-views";
import { htmlState, escaped } from "../modules/document-model/document-server";
import type { Field, Row, View, Identity } from "../modules/shared/types";
const field = (type: Field["type"]): Field => ({
  id: "value",
  name: "Wert",
  type,
});
const rowsFor = (...values: unknown[]): Row[] =>
  values.map((value, i) => ({
    id: String(i),
    page_id: "page",
    cells: { value },
    position: i,
    created_at: "",
    updated_at: "",
    created_by: "",
    updated_by: "",
    version: 1,
  }));
const baseView: View = {
  id: "table",
  name: "Table",
  type: "table",
  filters: [],
  sorts: [],
};
test("imported property IDs never read inherited settings or alter result prototypes", () => {
  for (const id of ["constructor", "toString", "__proto__"]) {
    const f = { ...field("number"), id };
    const config = calculationsSchema.parse(Object.fromEntries([[id, "sum"]]));
    assert.equal(Object.hasOwn(config, id), true);
    assert.equal(calculationFor(config, id), "sum");
    assert.equal(calculationFor({}, id), undefined);
    const source = { ...rowsFor(0)[0], cells: Object.fromEntries([[id, 2]]) };
    const cells = computedCells(source, [f]);
    assert.equal(Object.getPrototypeOf(cells), Object.prototype);
    assert.equal(Object.hasOwn(cells, id), true);
    assert.equal(cells[id], 2);
    assert.equal(
      columnSummary(f, [{ ...source, cells }], calculationFor(config, id))!
        .value,
      2,
    );
    assert.equal(
      columnSummary(f, [
        { ...source, cells: computedCells({ ...source, cells: {} }, [f]) },
      ])!.value,
      0,
    );
  }
  assert.equal(calculationsSchema.safeParse([["x", "sum"]]).success, false);
});
test("column calculation schemas constrain operations, count and field types", () => {
  assert.equal(columnCalculations.length, 20);
  assert.equal(
    viewSchema.safeParse({ ...baseView, calculations: { value: "eval" } })
      .success,
    false,
  );
  assert.equal(
    viewSchema.safeParse({
      ...baseView,
      calculations: Object.fromEntries(
        Array.from({ length: 81 }, (_, i) => [String(i), "sum"]),
      ),
    }).success,
    false,
  );
  assert.equal(
    viewSchema.safeParse({ ...baseView, calculations: { value: "none" } })
      .success,
    true,
  );
  assert.equal(calculationOptions(field("text")).includes("sum"), false);
  assert.equal(
    calculationOptions(field("checkbox")).includes("percent_checked"),
    true,
  );
  assert.equal(
    calculationOptions(field("formula")).includes("earliest_date"),
    true,
  );
  assert.throws(
    () => validateCalculations({ missing: "count" }, [field("number")]),
    /unbekannte/,
  );
  assert.deepEqual(
    validateCalculations({ value: "sum" }, [field("text")], [field("number")]),
    {},
  );
});
test("numeric column calculations handle zeros, empty cells, invalid values and finite statistics", () => {
  const f = field("number"),
    rows = rowsFor(0, 2, 4, null, "", "bad");
  for (const [operation, expected] of [
    ["sum", 6],
    ["average", 2],
    ["median", 2],
    ["min", 0],
    ["max", 4],
    ["range", 4],
  ] as const) {
    const result = columnSummary(f, rows, operation)!;
    assert.equal(result.value, expected, operation);
    assert.equal(result.errors, 1);
  }
  assert.equal(columnSummary(f, [], "sum")!.value, 0);
  assert.equal(columnSummary(f, [], "average")!.value, null);
  assert.equal(
    columnSummary(f, rowsFor(Number.MIN_VALUE, Number.MIN_VALUE), "average")!
      .value,
    Number.MIN_VALUE,
  );
  assert.equal(
    columnSummary(f, rowsFor(Number.MIN_VALUE, Number.MIN_VALUE), "median")!
      .value,
    Number.MIN_VALUE,
  );
  assert.equal(
    columnSummary(f, rowsFor(Number.MAX_VALUE, Number.MAX_VALUE), "sum")!
      .overflow,
    true,
  );
  assert.equal(
    columnSummary(f, rowsFor(Number.MAX_VALUE, Number.MAX_VALUE), "average")!
      .value,
    Number.MAX_VALUE,
  );
  assert.equal(
    columnSummary(f, rowsFor(-Number.MAX_VALUE, Number.MAX_VALUE), "median")!
      .value,
    0,
  );
  assert.equal(
    columnSummary(f, rowsFor(-Number.MAX_VALUE, Number.MAX_VALUE), "range")!
      .overflow,
    true,
  );
  assert.equal(columnSummary(f, rows, "none"), null);
  assert.match(
    summaryText(columnSummary(f, rows, "sum")!),
    /Σ 6 \(1 fehlerhaft\)/,
  );
});
test("a rollup that shows a share is summed up as one", () => {
  const f = { ...field("rollup"), aggregate: "percent_checked" as const },
    rows = rowsFor(0.25, 0.5);
  assert.match(summaryText(columnSummary(f, rows, "sum")!, f), /^Σ 75\s?%$/);
  assert.match(summaryText(columnSummary(f, rows, "average")!, f), /^Ø 37,5\s?%$/);
  const plain = { ...field("rollup"), aggregate: "sum" as const };
  assert.equal(summaryText(columnSummary(plain, rows, "sum")!, plain), "Σ 0,75");
});
test("count and percentage calculations distinguish row counts, empty cells and list values", () => {
  const f = field("multiselect"),
    rows = rowsFor(["A", "B"], ["A"], [], null);
  for (const [operation, expected] of [
    ["count", 4],
    ["count_values", 3],
    ["count_unique", 2],
    ["count_empty", 2],
    ["count_not_empty", 2],
    ["percent_empty", 0.5],
    ["percent_not_empty", 0.5],
  ] as const)
    assert.equal(
      columnSummary(f, rows, operation)!.value,
      expected,
      operation,
    );
  assert.equal(
    columnSummary(field("number"), rowsFor(0, null), "count_not_empty")!.value,
    1,
  );
  assert.equal(columnSummary(f, [], "percent_empty")!.value, 0);
  assert.match(summaryText(columnSummary(f, rows, "percent_empty")!), /50\s?%/);
  assert.equal(
    columnSummary(field("text"), rowsFor("#ERROR"), "count_not_empty")!.value,
    1,
  );
});
test("checkbox percentages treat missing values as unchecked and report invalid computed values", () => {
  const f = field("checkbox"),
    rows = rowsFor(true, false, null, "bad");
  assert.equal(columnSummary(f, rows, "count_checked")!.value, 1);
  assert.equal(columnSummary(f, rows, "count_unchecked")!.value, 2);
  assert.equal(columnSummary(f, rows, "percent_checked")!.value, 1 / 3);
  assert.equal(columnSummary(f, rows, "percent_unchecked")!.errors, 1);
  // Unchecked counts as empty, like the "ist leer" filter.
  assert.equal(columnSummary(f, rowsFor(false), "count_not_empty")!.value, 0);
  assert.equal(columnSummary(f, rowsFor(false), "count_empty")!.value, 1);
});
test("date calculations compare ISO instants in UTC, reject impossible dates and normalize metadata", () => {
  const f = field("date"),
    rows = rowsFor(
      "2026-03-29T01:00+01:00",
      "2026-03-30T02:00+02:00",
      "2026-02-30",
      null,
    );
  assert.equal(columnSummary(f, rows, "date_range")!.value, 1);
  assert.equal(
    columnSummary(f, rows, "earliest_date")!.value,
    "2026-03-29T01:00+01:00",
  );
  assert.equal(columnSummary(f, rows, "latest_date")!.errors, 1);
  assert.equal(
    columnSummary(f, rowsFor("2026-09-23", "2026-09-24"), "date_range")!.value,
    1,
  );
  assert.equal(
    columnSummary(
      field("created_at"),
      rowsFor("2026-09-23 12:30:00"),
      "earliest_date",
    )!.value,
    "2026-09-23T12:30:00Z",
  );
  assert.equal(
    columnSummary(f, rowsFor("2026-09-23T12:30"), "earliest_date")!.value,
    "2026-09-23T12:30Z",
  );
  assert.equal(
    summaryText(columnSummary(f, rows, "earliest_date")!),
    "Frühestes Datum 2026-03-29 00:00 (1 fehlerhaft)",
  );
});
test("formula and access errors are disclosed and excluded without coercing text into numbers", () => {
  const f = field("formula"),
    rows = rowsFor(2, "#ACCESS", "#DIV/0", "3");
  assert.equal(columnSummary(f, rows, "sum")!.value, 2);
  assert.equal(columnSummary(f, rows, "sum")!.errors, 3);
  assert.equal(columnSummary(f, rows, "count")!.value, 4);
  assert.equal(columnSummary(f, rows, "count_not_empty")!.value, 2);
  assert.equal(columnSummary(f, rows, "percent_not_empty")!.value, 1);
  assert.equal(columnSummary(f, rows), null);
  const computed = computedCells(rowsFor(0)[0], [
    field("number"),
    { id: "f", name: "F", type: "formula", formula: "1/value" },
  ]);
  assert.equal(
    columnSummary(
      { ...f, id: "f" },
      [{ ...rowsFor(0)[0], cells: computed }],
      "sum",
    )!.errors,
    1,
  );
});
test("summaries follow filtered rows and multi-valued groups without double counting the overall result", () => {
  const fields: Field[] = [
    field("number"),
    { id: "tags", name: "Tags", type: "multiselect", options: ["A", "B"] },
  ];
  const rows = rowsFor(1, 3, 5).map((row, i) => ({
    ...row,
    cells: { ...row.cells, tags: i === 1 ? ["A", "B"] : ["A"] },
  }));
  const filtered = queryRows(rows, fields, {
    ...baseView,
    filters: [{ field: "value", op: "gt", value: "1" }],
  });
  assert.equal(columnSummary(fields[0], filtered, "sum")!.value, 8);
  const groups = databaseGroups(filtered, fields[1], {}, []);
  assert.deepEqual(
    groups
      .map((group) => columnSummary(fields[0], group.rows, "sum")!.value)
      .sort(),
    [0, 3, 8],
  );
  assert.equal(columnSummary(fields[0], filtered, "sum")!.value, 8);
});

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(
  join(tmpdir(), "flowplan-calculations-"),
);
const { id, run, one } = await import("../modules/platform/db");
const { command, database, rows, bootstrap } = await import("../modules/api/api");
const { linkedDatabaseData } = await import("../modules/databases/linked-databases");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { exportArchive, importArchive } = await import("../modules/import-export/archive");
async function user(): Promise<Identity> {
  const uid = id();
  await run(
    "INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)",
    uid,
    uid,
    "Calculations",
    `${uid}@test.invalid`,
  );
  return {
    id: uid,
    name: "Calculations",
    email: `${uid}@test.invalid`,
    disabled: 0,
    created_at: "",
    isAdmin: false,
    groups: [],
  };
}
const owner = await user(),
  viewer = await user(),
  wid = await createWorkspace(owner.id, "Calculations"),
  sid = (await bootstrap(owner, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const act = async <Input extends { action: string }>(data: Input, actor = owner): Promise<any> =>
  await command(actor, data);
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  field("number"),
];
const configured: View = {
  ...baseView,
  calculations: { title: "count", value: "average" },
};
async function fixture() {
  const pid = createdResult(await act({
    action: "page.create",
    workspaceId: wid,
    spaceId: sid,
    kind: "database",
    title: "Calculation fixture",
  })).id;
  await act({
    action: "database.update",
    pageId: pid,
    version: 1,
    fields,
    views: [
      configured,
      { ...baseView, id: "other", calculations: { value: "max" } },
    ],
  });
  await act({ action: "row.create", pageId: pid, cells: { title: "A", value: 4 } });
  return pid;
}
test("server protects calculation settings with rights, locks and versions and cleans changed properties", async () => {
  const pid = await fixture(),
    input = {
      action: "database.update",
      pageId: pid,
      version: (await database(pid)).version,
      fields,
      views: [configured],
    };
  await assert.rejects(async () => await act(input, viewer), /Berechtigung/);
  await assert.rejects(async () => await act({ ...input, version: 0 }), /geändert/);
  await assert.rejects(
    async () =>
      await act({
        ...input,
        views: [{ ...configured, calculations: { missing: "count" } }],
      }),
    /Berechnung/,
  );
  await assert.rejects(
    async () =>
      await act({
        ...input,
        views: [{ ...configured, calculations: { title: "sum" } }],
      }),
    /Berechnung/,
  );
  await run("UPDATE pages SET locked=1 WHERE id=?", pid);
  await assert.rejects(async () => await act(input), /schreibgeschützt/);
  await run("UPDATE pages SET locked=0 WHERE id=?", pid);
  await act({ ...input, fields: [fields[0], field("text")] });
  assert.deepEqual((await database(pid)).views[0].calculations, { title: "count" });
  await act({ ...input, version: (await database(pid)).version, fields: [fields[0]] });
  assert.deepEqual((await database(pid)).views[0].calculations, { title: "count" });
});
test("linked calculations remain independent, reject invalid settings and follow source property removal", async () => {
  const pid = await fixture(),
    host = (await act({
      action: "page.create",
      workspaceId: wid,
      spaceId: sid,
      title: "Linked",
      kind: "document",
    })).id,
    blockId = id();
  const html = `<div data-linked-database="${blockId}" data-linked-source="${pid}" data-linked-version="1" data-linked-views="${escaped(JSON.stringify([baseView]))}">Linked</div>`;
  await run(
    "UPDATE documents SET html=?,state=? WHERE page_id=?",
    html,
    htmlState(html),
    host,
  );
  const input = {
    action: "linked.command",
    pageId: host,
    blockId,
    generation: "1",
    sourceVersion: (await database(pid)).version,
    mutation: {
      action: "database.update",
      version: 1,
      fields: (await database(pid)).fields,
      views: [{ ...baseView, calculations: { value: "median" } }],
    },
  };
  await assert.rejects(async () => await act(input, viewer), /Berechtigung/);
  await act(input);
  assert.equal(
    (await linkedDatabaseData(owner, host, blockId)).database.views[0].calculations
      ?.value,
    "median",
  );
  assert.equal((await database(pid)).views[0].calculations?.value, "average");
  await assert.rejects(async () => await act(input), /Einbettung/);
  await assert.rejects(
    async () =>
      await act({
        ...input,
        mutation: {
          ...input.mutation,
          version: 2,
          views: [{ ...baseView, calculations: { title: "sum" } }],
        },
      }),
    /Berechnung/,
  );
  assert.deepEqual(
    availableLinkedViews(
      [{ ...baseView, calculations: { value: "sum", title: "count" } }],
      [fields[0]],
      [],
    )[0].calculations,
    { title: "count" },
  );
  await act({
    action: "database.update",
    pageId: pid,
    version: (await database(pid)).version,
    fields: [fields[0]],
    views: (await database(pid)).views,
  });
  assert.deepEqual(
    (await linkedDatabaseData(owner, host, blockId)).database.views[0].calculations,
    {},
  );
});
test("calculation preferences survive independent view copies, templates, snapshots and ZIP restoration", async () => {
  const pid = await fixture(),
    expected = (await database(pid)).views.map((view) => view.calculations);
  const check = async (target: string) =>
    assert.deepEqual(
      (await database(target)).views.map((view) => view.calculations),
      expected,
    );
  await check((await act({ action: "page.duplicate", pageId: pid })).id);
  const templateId = (await act({
    action: "template.save",
    pageId: pid,
    name: "Calculations",
  })).id;
  await check(
    (await act({
      action: "page.create",
      workspaceId: wid,
      spaceId: sid,
      title: "Template copy",
      templateId,
    })).id,
  );
  await act({ action: "page.snapshot", pageId: pid });
  const snapshotId = (await one<{ id: string }>(
    "SELECT id FROM snapshots WHERE page_id=? ORDER BY seq DESC",
    pid,
  ))!.id;
  await act({
    action: "database.update",
    pageId: pid,
    version: (await database(pid)).version,
    fields,
    views: [baseView],
  });
  await act({ action: "snapshot.restore", pageId: pid, snapshotId });
  await check(pid);
  const target = await createWorkspace(owner.id, "Restored"),
    imported = await importArchive(
      owner,
      target,
      await exportArchive(owner, wid),
    );
  await check(imported.pageIds[pid]);
  assert.equal((await rows(imported.pageIds[pid])).length, 1);
});
