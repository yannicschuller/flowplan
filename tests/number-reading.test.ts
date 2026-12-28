import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keysOf } from "./helpers/keys-of";
import { createdResult } from "./helpers/created-result";
import type { PagePropertyDef } from "../modules/document-model/page-properties";
import type { Field, FieldType, Identity, Row, View } from "../modules/shared/types";

// Numbers and other values written as text, read the same wherever they come
// in: typed, CSV, frontmatter, a page's property, a form, the AI, another
// database – and when a property changes its type (#1411, #1410).
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-numbers-"));
const { readNumber } = await import("../modules/database-model/table-database");
const { csvImporter } = await import("../modules/databases/database-csv");
const { conditionMet } = await import("../modules/database-model/form-logic");
const { numberFrom } = await import("../modules/databases/page-record-values");
const { parsePropertyValue } = await import("../modules/documents/page-properties-server");
const { toNumber } = await import("../modules/workflows/values");
const { constrainAiValue } = await import("../modules/ai/database-fields");
const { convertStored, typeChanges } = await import("../modules/databases/type-conversion");
const { formatNumber } = await import("../modules/database-model/field-format");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { isNumber, isText } = await import("../modules/workflows/placeholders");
const { id, run, all, one } = await import("../modules/platform/db");

const WRITTEN: [string, number][] = [
  ["12,5", 12.5],
  ["12.5", 12.5],
  ["1.234,56", 1234.56],
  ["1,234.56", 1234.56],
  ["1\u202f234,56", 1234.56],
  ["1.234.567", 1234567],
  ["1,234,567", 1234567],
  ["-3", -3],
  ["−3,5", -3.5],
  ["0", 0],
  // As Intl writes it in the three languages.
  ...["de-DE", "en-GB", "fr-FR"].map((tag): [string, number] => [new Intl.NumberFormat(tag, { minimumFractionDigits: 2 }).format(-9876543.21), -9876543.21]),
];
const number: Field = { id: "n", name: "Zahl", type: "number" };
type Cell = Row["cells"][string];
type Read = (text: string) => Cell;
const readers = {
  file: readNumber,
  csv: (text) => csvImporter([number], [number], { untitled: "", unavailable: "" })({ Zahl: text }).n,
  "page to record": numberFrom,
  workflow: (text) => toNumber(text.replace("−", "-")),
  ai: (text) => constrainAiValue(number, text.replace("−", "-")),
} satisfies Record<string, Read>;
for (const [name, read] of Object.entries<Read>(readers))
  test(`numbers as people write them: ${name}`, () => {
    for (const [text, value] of WRITTEN) assert.equal(read(text), value, text);
  });
test("… in a page property and a form's condition", async () => {
  const def: PagePropertyDef = { id: "p", name: "Preis", type: "number", options: [], position: 0 };
  for (const [text, value] of WRITTEN) {
    assert.equal(await parsePropertyValue(def, text, "w"), value, text);
    assert.equal(conditionMet({ field: "n", op: "gte", value: text }, { n: value }), true, text);
    assert.equal(conditionMet({ field: "n", op: "lte", value: text }, { n: value }), true, text);
  }
  await assert.rejects(parsePropertyValue(def, "zwölf", "w"));
});

// Home-made reading ("1.234,56" was no number at all) belongs into
// readNumber(); these read something else (a duration, a size, a term).
test("no other place turns a comma into a point by itself", () => {
  const known = new Set(["modules/ai/database-fields.ts", "modules/database-model/capture-parse.ts", "modules/shared/durations.ts", "modules/shared/read-number.ts", "modules/math/math-solve.ts", "modules/office/office-doc-page.ts", "modules/databases/page-record-values.ts", "modules/platform/storage.ts", "modules/shared/study-schema.ts", "modules/study/study-search.ts", "modules/database-model/table-database.ts", "modules/import-export/tracker-import.ts", "modules/whiteboards/whiteboard-estimation.ts", "modules/whiteboards/whiteboard-facilitation.ts", "modules/workflows/placeholders.ts", "modules/workflows/values.ts", "modules/i18n/i18n-errors.ts", "modules/import-export/importers/notion-props.ts"]);
  const files = execFileSync("grep", ["-rlE", String.raw`replace\(("|')?/?,/?g?("|')?, ?("|')\.("|')\)`, "modules", "--exclude-dir=ui", "--include=*.ts", "--include=*.tsx"], { encoding: "utf8" }).trim().split("\n");
  assert.deepEqual(files.filter((f) => !known.has(f)), []);
});

type Kind = Partial<Field> & { type: FieldType };
const from = (field: Kind): Field => ({ id: "x", name: "Wert", ...field });
const title: Field = { id: "title", name: "Name", type: "text" };
const change = (before: Kind, after: Kind) => typeChanges([title, from(before)], [title, from(after)])[0];
const STORED = {
  text: ["12,5", "1.234,56", "24.12.2026", "2026-12-24", "ja", "irgend\\_was", "A, B"],
  number: [12.5, 1234.567, 1.234, -3, 0],
  select: ["Offen", "12"],
  multiselect: [["A"], ["A", "B"], []],
  aliases: [["DoD"], ["DoD", "PAC"]],
  date: ["2026-12-24", "2026-12-24T14:30"],
  checkbox: [true, false],
  url: ["https://example.org"],
  email: ["a@example.org"],
  phone: ["030 1234"],
  person: ["cea38fa8-8e61-4144-aa88-90f1d0c0ffee"],
  relation: [["1b0c0c4e-3f6e-4b44-9d43-2c2f1a6a7b10"]],
  files: [["https://example.org/a.pdf"]],
  checklist: [[{ id: "a", text: "Milch", done: true }]],
  time: [5400],
} satisfies Partial<Record<FieldType, Cell[]>>;

test("every change of type and back: the value is there again, in any language", () => {
  const lost: string[] = [];
  const words = (v: Cell) => JSON.stringify(v === false || v === "" || (Array.isArray(v) && !v.length) ? null : v);
  for (const decimal of [",", "."] as const)
    for (const a of keysOf(STORED))
      for (const b of keysOf(STORED)) {
        if (a === b) continue;
        const values: Cell[] = STORED[a];
        for (const value of values) {
          const there = convertStored(value, change({ type: a }, { type: b }), decimal);
          const back = convertStored(there, change({ type: b }, { type: a }), decimal);
          // Text says the same in its new spelling ("24.12.2026" → a date).
          if (a === "text" && !isText(there)) continue;
          if (a === "text" && b === "date" && /^\d{4}-/.test(String(there))) continue;
          // Numbers become options with the text's own step (#1410).
          if (a === "select" && b === "number" && isNumber(there)) continue;
          // Lists as text come back through their options (#1410).
          if (a === "multiselect" && isText(there)) continue;
          if (words(back) !== words(value)) lost.push(`${a} → ${b} → ${a}: ${JSON.stringify(value)} → ${JSON.stringify(there)} → ${JSON.stringify(back)}`);
        }
      }
  assert.deepEqual(lost, []);
});

test("a changed type takes the values it can hold and leaves the others", () => {
  const to = (value: Cell, a: Kind, b: Kind, decimal: "," | "." = ",") => convertStored(value, change(a, b), decimal);
  assert.equal(to("1.234", { type: "text" }, { type: "number" }), 1234);
  assert.equal(to("1.234", { type: "text" }, { type: "number" }, "."), 1.234);
  assert.equal(to("zwölf", { type: "text" }, { type: "number" }), "zwölf");
  assert.equal(to("24.12.2026", { type: "text" }, { type: "date" }), "2026-12-24");
  assert.equal(to("ja", { type: "text" }, { type: "checkbox" }), true);
  assert.equal(to("offen", { type: "text" }, { type: "checkbox" }), "offen");
  assert.equal(to(12.5, { type: "number" }, { type: "text" }), "12,5");
  assert.equal(to(["*A*", "B"], { type: "multiselect" }, { type: "text" }), "\\*A\\*, B");
  assert.deepEqual(to("Offen", { type: "select" }, { type: "multiselect" }), ["Offen"]);
  assert.equal(to(["A"], { type: "multiselect" }, { type: "select" }), "A");
  assert.deepEqual(to(["A", "B"], { type: "multiselect" }, { type: "select" }), ["A", "B"]);
});

test("the records of a database follow, a version keeps how it was", async () => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "owner", "owner@test.invalid");
  const owner: Identity = { id: uid, name: "owner", email: "owner@test.invalid", groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const wid = await createWorkspace(uid, "W"),
    space = (await bootstrap(owner, wid)).spaces[0].id;
  const act = async <Input extends { action: string }>(body: Input) => await command(owner, body);
  const made = async <Input extends { action: string }>(body: Input) => createdResult(await act(body)).id;
  const view: View = { id: "t", name: "T", type: "table", filters: [], sorts: [] };
  const make = async (fields: Field[]) => {
    const pageId = await made({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "D" });
    await act({ action: "database.update", pageId, version: (await database(pageId)).version, fields, views: [view] });
    return pageId;
  };
  const pageId = await make([title, from({ type: "text" })]);
  const rows: string[] = [];
  for (const x of ["1.234,56", "12,5", "offen"]) rows.push(await made({ action: "row.create", pageId, cells: { title: x, x } }));
  const stored = async (rid: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells);
  const before = (await all("SELECT id FROM snapshots WHERE page_id=?", pageId)).length;
  await act({ action: "database.update", pageId, version: (await database(pageId)).version, fields: [title, from({ type: "number" })], views: [view] });
  assert.deepEqual((await Promise.all(rows.map(stored))).map((c) => c.x), [1234.56, 12.5, "offen"]);
  assert.equal((await all("SELECT id FROM snapshots WHERE page_id=?", pageId)).length, before + 1);

  // Copying into a number property of another database (modules/databases/row-transfer.ts).
  const source = await make([title, from({ type: "text" })]),
    target = await make([title, from({ type: "number" })]);
  const rid = await made({ action: "row.create", pageId: source, cells: { title: "A", x: "1.234,56" } });
  await act({ action: "rows.transfer", pageId: source, rowIds: [rid], targetPageId: target, mode: "copy" });
  const copy = (await one<{ cells: string }>("SELECT cells FROM rows WHERE page_id=?", target))!;
  assert.equal(JSON.parse(copy.cells).x, 1234.56);
  assert.equal(formatNumber(1234.56), "1.234,56");
});
