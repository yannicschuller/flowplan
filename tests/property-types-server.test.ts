import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
import { keysOf } from "./helpers/keys-of";
import type { Field, FieldType, Identity, Row } from "../modules/shared/types";

// The places that write a record's values on the server, over one database
// with every property type: the query block, notices, a record's history,
// widgets and linked blocks on published pages. The texts themselves are in
// tests/property-type-matrix.test.ts; here no place may show an id, JSON or
// a stored date.
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-types-server-"));
process.env.APP_URL = "https://flowplan.example.test";
const { one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database } = await import("../modules/api/api");
const { runQueryBlock } = await import("../modules/documents/query-block-server");
const { buildNotice } = await import("../modules/notifications/notification-events");
const { rowActivity } = await import("../modules/databases/row-activity");
const { withPlaceholders } = await import("../modules/databases/record-template-apply");
const { withContentLocale } = await import("../modules/platform/content-locale");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Anna", "anna@example.test");
const anna: Identity = { id: uid, name: "Anna", email: "anna@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(uid, "Agentur");
const spaceId = (await bootstrap(anna, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(input: Input) => await command(anna, input);
const made = async <Input extends { action: string }>(input: Input) => createdResult(await act(input)).id;
const page = async (title: string, kind = "database") => await made({ action: "page.create", workspaceId: wid, spaceId, title, kind });
const setFields = async (pageId: string, fields: Field[]) => {
  const d = await database(pageId);
  await act({ action: "database.update", pageId, version: d.version, fields, views: d.views });
};
const customers = await page("Kunden");
await setFields(customers, [
  { id: "title", name: "Name", type: "text" },
  { id: "owner", name: "Betreuung", type: "person" },
]);
const customer = await made({ action: "row.create", pageId: customers, cells: { title: "Druckerei", owner: uid } });
const SPRINT = "5b0c0c4e-3f6e-4b44-9d43-2c2f1a6a7b11";

type Shown = { field?: Partial<Field>; value?: Row["cells"][string]; text: string };
const SHOWN = {
  number: { field: { format: "eur" }, value: 1234.5, text: "1.234,50 €" },
  // The fork's date format, whatever the language.
  date: { value: "2026-12-01", text: "2026-12-01" },
  select: { field: { options: ["Offen"] }, value: "Offen", text: "Offen" },
  multiselect: { field: { options: ["A", "B"] }, value: ["A", "B"], text: "A, B" },
  checkbox: { value: true, text: "✓" },
  checklist: { value: [{ id: "a", text: "Milch", done: true }, { id: "b", text: "Brot", done: false }], text: "1/2" },
  person: { value: uid, text: "Anna" },
  relation: { field: { relationPage: customers }, value: [customer], text: "Druckerei" },
  rollup: { field: { relationField: "relation", rollupField: "owner", aggregate: "show_original" }, text: "Anna" },
  formula: { field: { formula: 'prop("number") * 2', format: "eur" }, text: "2.469,00 €" },
  created_by: { text: "Anna" },
  sprint: { value: SPRINT, text: "Sprint 4" },
} satisfies Partial<Record<FieldType, Shown>>;
const db = await page("Projekte");
const types = keysOf(SHOWN).map((type): [FieldType, Shown] => [type, SHOWN[type]]);
await setFields(db, [{ id: "title", name: "Name", type: "text" }, { id: "note", name: "note", type: "text" }, ...types.map(([type, s]): Field => ({ id: type, name: type, type, ...s.field }))]);
await run("UPDATE databases SET settings=? WHERE page_id=?", JSON.stringify({ sprints: [{ id: SPRINT, name: "Sprint 4", start: "2026-12-01", end: "2026-12-14" }] }), db);
const row = await made({ action: "row.create", pageId: db, cells: { title: "Webseite", note: "**Fett**", ...Object.fromEntries(types.filter(([, s]) => s.value !== undefined).map(([type, s]) => [type, s.value])) } });
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");
const BAD = /[0-9a-f]{8}-[0-9a-f]{4}-|\{"|\*\*/;

test("the query block shows columns and groups as people read them", async () => {
  const host = await page("Übersicht", "document");
  const all = await withContentLocale("de", async () => {
    const shown = new Map<string, string>();
    for (const [type, s] of types) {
      const config = JSON.stringify({ v: 1, source: "query", query: "title:Webseite type:record", display: "table", columns: [`prop:${type}`], group: `prop:${type}` });
      const result = await runQueryBlock(anna, host, config);
      assert.equal(result.mode, "items");
      if (result.mode !== "items") continue;
      shown.set(type, plain(result.items[0]?.values[type] ?? ""));
      assert.equal(plain(result.groups[0]?.label ?? ""), s.text, `group by ${type}`);
    }
    return shown;
  });
  assert.deepEqual(Object.fromEntries(all), Object.fromEntries(types.map(([type, s]) => [type, s.text])));
});

test("a notice names values, never ids, JSON or marks", async () => {
  const notice = await buildNotice("row.created", { pageId: db, rowId: row }, "Anna", anna);
  const values = Object.fromEntries(notice.changes.map((c) => [c.name, c.value]));
  for (const [name, value] of Object.entries(values)) assert.doesNotMatch(value, BAD, name);
  assert.deepEqual([values.note, values.checklist, values.sprint, values.person, values.relation], ["Fett", "1/2", "Sprint 4", "Anna", "Druckerei"]);
});

test("a record's history writes numbers as its cells, for assistants as stored", async () => {
  const { version } = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", row))!;
  await act({ action: "row.update", pageId: db, rowId: row, version, cells: { number: 99.5, note: "*neu*" } });
  const read = async (plainText?: boolean) => {
    const { entries } = await withContentLocale("de", () => rowActivity(anna, db, row, { plain: plainText }));
    return Object.fromEntries(entries.flatMap((e) => (e.field && e.to?.kind === "text" ? [[e.field.id, plain(e.to.text)]] : [])));
  };
  const shown = await read();
  assert.equal(shown.number, "99,50 €");
  assert.equal(shown.note, "neu");
  assert.equal((await read(true)).number, "99.5");
});

test("a placeholder never writes a code, an id or a stored date", async () => {
  const d = await database(db);
  const stored = (await one<{ id: string; page_id: string; cells: string; created_by: string; created_at: string; updated_at: string; updated_by: string }>("SELECT * FROM rows WHERE id=?", row))!;
  const pageRow = (await one<never>("SELECT * FROM pages WHERE id=?", db))!;
  await withPlaceholders(pageRow, d.fields, { ...stored, cells: JSON.parse(stored.cells) }, anna, "UTC", (resolve) => {
    for (const f of d.fields.slice(1)) assert.doesNotMatch(resolve(f.name) ?? "", /[0-9a-f]{8}-[0-9a-f]{4}-|\{"|^#[A-Z]/, f.type);
    assert.equal(resolve("sprint"), "Sprint 4");
  });
});
