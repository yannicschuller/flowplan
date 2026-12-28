import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../lib/types";

// How a column of an imported file writes its numbers and days is told by all
// of its values, on every import path (lib/table-database.ts columnReading).
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-columns-"));
const { columnReading, detectColumnType, readColumnDate, readColumnNumber, tableToDatabase } = await import("../lib/table-database");
const { csvImporter } = await import("../lib/database-csv");
const { notionCsvColumns } = await import("../lib/importers/notion-props");
const { propertyColumns } = await import("../lib/importers/property-columns");
const { importReport } = await import("../lib/importers/types");
const { parseJira } = await import("../lib/tracker-import");
const { importMarkdownRecords } = await import("../lib/markdown-records");
const { command, database, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { id, run, all } = await import("../lib/db");

const numbers = (values: string[]) => values.map((v) => readColumnNumber(v, columnReading(values)));
const days = (values: string[]) => values.map((v) => readColumnDate(v, columnReading(values)));

test("the column tells whether 1,234 is a thousand", () => {
  assert.deepEqual(numbers(["1,234", "2,5"]), [1.234, 2.5]);
  assert.deepEqual(numbers(["1,234", "2.5"]), [1234, 2.5]);
  assert.deepEqual(numbers(["1,234", "1,234,567"]), [1234, 1234567]);
  assert.deepEqual(numbers(["1.234", "1.234,50"]), [1234, 1234.5]);
  assert.deepEqual(numbers(["-1.234", "0,500"]), [-1234, 0.5]);
  // Nothing tells, or both do: as before.
  assert.deepEqual(numbers(["1,234", "12"]), [1.234, 12]);
  assert.deepEqual(numbers(["1,234", "2,5", "2.5"]), [1.234, 2.5, 2.5]);
});

test("the column tells whether the day comes first", () => {
  assert.deepEqual(days(["24/12/2026", "03/04/2026"]), ["2026-12-24", "2026-04-03"]);
  assert.deepEqual(days(["12/24/2026", "03/04/2026"]), ["2026-12-24", "2026-03-04"]);
  assert.deepEqual(days(["24/12/2026 14:30", "03/04/2026 2:05 PM"]), ["2026-12-24T14:30", "2026-04-03T14:05"]);
  // Nothing tells: such a day is not guessed.
  assert.deepEqual(days(["03/04/2026", "05/05/2026"]), [null, "2026-05-05"]);
  assert.deepEqual(days(["03/04/2026", "24/12/2026", "12/24/2026"]), [null, "2026-12-24", "2026-12-24"]);
  assert.deepEqual(days(["31/02/2026", "24/24/2026"]), [null, null]);
  assert.equal(detectColumnType(["24/12/2026", "03/04/2026"].map((text) => ({ text }))), "date");
  assert.equal(detectColumnType(["03/04/2026", "04/05/2026"].map((text) => ({ text }))), "text");
});

const amount: Field = { id: "n", name: "Betrag", type: "number" };
const due: Field = { id: "d", name: "Fällig", type: "date" };
test("CSV and Excel, a document's table, Notion, notes and Jira read their columns", () => {
  const rows = [
    { Betrag: "1,234", Fällig: "03/04/2026" },
    { Betrag: "2.5", Fällig: "24/12/2026" },
  ];
  const ctx = { untitled: "Untitled", unavailable: "Not available" };
  assert.deepEqual(rows.map(csvImporter([amount, due], [amount, due], ctx, rows)), [
    { n: 1234, d: "2026-04-03" },
    { n: 2.5, d: "2026-12-24" },
  ]);
  const cell = (text: string) => ({ text });
  const table = tableToDatabase([["Name", "Betrag", "Fällig"], ["a", "1,234", "03/04/2026"], ["b", "2.5", "24/12/2026"]].map((r) => r.map(cell)) as never);
  assert.deepEqual(table!.fields.map((f) => f.type), ["text", "number", "date"]);
  assert.deepEqual(table!.rows.map((r) => [r.f1, r.f2]), [[1234, "2026-04-03"], [2.5, "2026-12-24"]]);

  const notion = (values: string[], type: "number" | "date") => {
    const column = notionCsvColumns(["Name", "X"], values.map((v) => ["a", v]), new Map([["X", type]]) as never, new Map() as never, (v) => v)[1];
    return [column.field.type, ...values.map((v) => column.value(v))];
  };
  assert.deepEqual(notion(["1.234", "2,5"], "number"), ["number", 1234, 2.5]);
  assert.deepEqual(notion(["1,234", "7"], "number"), ["number", 1234, 7]);
  assert.deepEqual(notion(["12", "unknown"], "number"), ["text", "12", "unknown"]);
  assert.deepEqual(notion(["03/04/2026", "24/12/2026"], "date"), ["date", "2026-04-03", "2026-12-24"]);

  const report = importReport();
  const pages = [{ properties: { Betrag: "1,234", Datum: "03/04/2026", Menge: 3 } }, { properties: { Betrag: "2.5", Datum: "24/12/2026", Menge: "viele" } }];
  const notes = propertyColumns(pages, new Map([["betrag", { type: "number" }], ["datum", { type: "date" }], ["menge", { type: "number" }]]) as never, [], report);
  assert.deepEqual(notes.fields.map((f) => f.type), ["number", "date", "text"]);
  assert.equal(report.counts.property, 1);
  assert.deepEqual(pages.map(notes.cells).map((c) => Object.values(c)), [[1234, "2026-04-03", "3"], [2.5, "2026-12-24", "viele"]]);

  const draft = parseJira("Summary,Issue key,Created,Due date,Story Points\na,A-1,24/12/2026,03/04/2026,\"2,5\"\n");
  const dates = draft.fields.filter((f) => f.type === "date").map((f) => draft.records[0].cells[f.id]);
  assert.deepEqual(dates, ["2026-12-24", "2026-04-03"]);
});

test("Markdown files: a value that is no number stays as text and is counted", async () => {
  const user = { id: id(), email: "columns@example.test", name: "Columns", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
  await run("INSERT INTO users(id,subject,email,name) VALUES(?,?,?,?)", user.id, user.id, user.email, user.name);
  const workspace = await createWorkspace(user.id, "Columns");
  const space = (await bootstrap(user)).spaces.find((s) => s.workspace_id === workspace)!.id;
  const page = ((await command(user, { action: "page.create", workspaceId: workspace, spaceId: space, kind: "database", title: "Ausgaben" })) as { id: string }).id;
  const fields = [(await database(page)).fields[0], amount, due];
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), page);
  const file = (title: string, n: string, d: string) => [`${title}.md`, Buffer.from(`---\ntitle: ${title}\nBetrag: "${n}"\nFällig: "${d}"\n---\nText`)] as [string, Buffer];
  const files = new Map([file("a", "1,234", "03/04/2026"), file("b", "2.5", "24/12/2026"), file("c", "etwa <3>", "bald")]);
  const plan = await importMarkdownRecords(user, page, files, { dryRun: true });
  assert.deepEqual(plan.unread, [{ name: "Betrag", values: 1 }, { name: "Fällig", values: 1 }]);
  await importMarkdownRecords(user, page, files, {});
  const rows = await all<{ cells: string; content: string }>("SELECT cells,content FROM rows WHERE page_id=? ORDER BY position", page);
  const cells = rows.map((r) => JSON.parse(r.cells));
  assert.deepEqual(cells.map((c) => [c.n, c.d]), [[1234, "2026-04-03"], [2.5, "2026-12-24"], [undefined, undefined]]);
  assert.match(rows[2].content, /Text.*Betrag: etwa &lt;3&gt;.*Fällig: bald/s);
  assert.doesNotMatch(rows[0].content, /Betrag/);
});
