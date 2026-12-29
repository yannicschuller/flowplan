// rows.import (the CSV import of a database): numbers, checkboxes and dates a
// property cannot hold are refused with the property's name, as row.update
// refuses them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-rows-import-"));
const { run, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap, database, rows } = await import("../lib/api");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Import", "import@example.test");
const owner = { id: uid, name: "Import", email: "import@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
const wid = await createWorkspace(owner.id, "Import");
const space = (await bootstrap(owner, wid)).spaces[0].id;

test("imported numbers, checkboxes and dates must fit their property", async () => {
  const pageId = ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Import", kind: "database" })) as { id: string }).id;
  const d = await database(pageId);
  await command(owner, {
    action: "database.update",
    pageId,
    version: d.version,
    views: d.views,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "n", name: "Zahl", type: "number" },
      { id: "d", name: "Datum", type: "date" },
      { id: "c", name: "Ok", type: "checkbox" },
      { id: "s", name: "Status", type: "select", options: ["Offen"] },
    ],
  });
  const importing = async (cells: Record<string, unknown>) => await command(owner, { action: "rows.import", pageId, rows: [{ title: "X", ...cells }] });
  await importing({ n: null, d: "", c: false, s: "" });
  await importing({ n: 1.5, d: "2026-11-05T09:30:00Z", c: true, s: "Offen" });
  for (const [cells, name] of [
    [{ n: "12 %" }, "Zahl"],
    [{ d: "2026-02-30" }, "Datum"],
    [{ d: "05.11.2026" }, "Datum"],
    [{ c: "vielleicht" }, "Ok"],
  ] as const)
    await assert.rejects(async () => await importing(cells), (e: Error & { status?: number }) => {
      assert.equal(e.status, 400);
      assert.match(e.message, new RegExp(`passt nicht in die Eigenschaft „${name}“`));
      return true;
    });
  assert.deepEqual(new Set((await rows(pageId)).map((r) => JSON.stringify([r.cells.n, r.cells.d]))), new Set(['[null,""]', '[1.5,"2026-11-05T09:30:00Z"]']));
});

test("values missing from select properties become options; too many new ones are refused", async () => {
  const pageId = ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Optionen", kind: "database" })) as { id: string }).id;
  const d = await database(pageId);
  await command(owner, {
    action: "database.update",
    pageId,
    version: d.version,
    views: d.views,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "s", name: "Status", type: "select", options: ["Offen"] },
      { id: "m", name: "Labels", type: "multiselect", options: ["Rot"] },
    ],
  });
  const result = (await command(owner, {
    action: "rows.import",
    pageId,
    rows: [
      { title: "A", s: "offen", m: ["rot", "Blau"] },
      { title: "B", s: "In Arbeit", m: ["Blau", "Grün"] },
      { title: "C", s: "", m: [] },
    ],
  })) as { imported: number; newOptions: { id: string; name: string; options: string[] }[] };
  assert.equal(result.imported, 3);
  assert.deepEqual(result.newOptions, [
    { id: "s", name: "Status", options: ["In Arbeit"] },
    { id: "m", name: "Labels", options: ["Blau", "Grün"] },
  ]);
  const fields = (await database(pageId)).fields;
  assert.deepEqual(fields.find((f) => f.id === "s")!.options, ["Offen", "In Arbeit"]);
  assert.deepEqual(fields.find((f) => f.id === "m")!.options, ["Rot", "Blau", "Grün"]);
  // Another letter case takes the option's spelling.
  const byTitle = new Map((await rows(pageId)).map((r) => [r.cells.title, r.cells]));
  assert.equal(byTitle.get("A")!.s, "Offen");
  assert.deepEqual(byTitle.get("A")!.m, ["Rot", "Blau"]);
  // Nothing new: no new options, the database stays as it was.
  const before = (await database(pageId)).version;
  const again = (await command(owner, { action: "rows.import", pageId, rows: [{ title: "D", s: "In Arbeit" }] })) as { newOptions: unknown[] };
  assert.deepEqual(again.newOptions, []);
  assert.equal((await database(pageId)).version, before);
  // A free-text column matched to a select property: refused, nothing added.
  await assert.rejects(
    async () => await command(owner, { action: "rows.import", pageId, rows: Array.from({ length: 101 }, (_, i) => ({ title: `T${i}`, s: `Text ${i}` })) }),
    (e: Error & { status?: number }) => {
      assert.equal(e.status, 400);
      assert.match(e.message, /101 neue Auswahl-Optionen/);
      return true;
    },
  );
  assert.equal((await database(pageId)).fields.find((f) => f.id === "s")!.options!.length, 2);
  assert.equal((await rows(pageId)).length, 4);
});

test("skipUnreadable: imports without the values a property cannot hold, and names them", async () => {
  const pageId = ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Ausgaben", kind: "database" })) as { id: string }).id;
  const d = await database(pageId);
  await command(owner, {
    action: "database.update",
    pageId,
    version: d.version,
    views: d.views,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "nr", name: "Nr", type: "number" },
      { id: "n", name: "Betrag", type: "number", defaultValue: { kind: "value", value: 5 } },
      { id: "d", name: "Datum", type: "date" },
      { id: "c", name: "Ok", type: "checkbox" },
    ],
  });
  type Answer = { imported: number; updated?: number; skipped?: { noKey: number }; unreadable?: { count: number; values: { index: number; field: string; name: string; value: string }[] } };
  const importing = async (rowsGiven: Record<string, unknown>[], more: Record<string, unknown> = {}) => (await command(owner, { action: "rows.import", pageId, rows: rowsGiven, ...more })) as Answer;
  const cells = async () => new Map((await rows(pageId)).map((r) => [r.cells.title, r.cells]));
  const file = () => [
    { title: "Miete", nr: 1, n: 950, d: "2026-11-02", c: true },
    { title: "Strom", nr: 2, n: "auf Anfrage", d: "2026-02-30", c: "vielleicht" },
  ];
  // Refused by default, and with anything but `true`: nothing is written.
  await assert.rejects(importing(file()), /„auf Anfrage“ passt nicht in die Eigenschaft „Betrag“/);
  await assert.rejects(importing(file(), { skipUnreadable: "yes" }), /passt nicht/);
  assert.equal((await rows(pageId)).length, 0);
  const answer = await importing(file(), { skipUnreadable: true });
  assert.equal(answer.imported, 2);
  assert.deepEqual(answer.unreadable, {
    count: 3,
    values: [
      { index: 1, field: "n", name: "Betrag", value: "auf Anfrage" },
      { index: 1, field: "d", name: "Datum", value: "2026-02-30" },
      { index: 1, field: "c", name: "Ok", value: "vielleicht" },
    ],
  });
  // Empty, not the property's default: the file has a column for it.
  const { title, n, d: day, c } = (await cells()).get("Strom")!;
  assert.deepEqual([title, n, day, c], ["Strom", null, "", false]);
  assert.equal((await cells()).get("Miete")!.n, 950);

  // An update by key keeps the record's value; a key that cannot be read is
  // a row without one.
  const update = await importing(
    [
      { title: "Miete neu", nr: 1, n: "neunhundert", d: "2026-12-01" },
      { title: "Ohne Nummer", nr: "keine", n: 1 },
    ],
    { skipUnreadable: true, match: { fieldId: "nr" } },
  );
  assert.deepEqual([update.imported, update.updated, update.skipped?.noKey, update.unreadable?.count], [0, 1, 1, 2]);
  const rent = (await cells()).get("Miete neu")!;
  assert.deepEqual([rent.n, rent.d, rent.c], [950, "2026-12-01", true]);

  // Many: all counted, the first 20 named.
  const many = await importing(Array.from({ length: 30 }, (_, i) => ({ title: `T${i}`, n: `x${i}` })), { skipUnreadable: true });
  assert.deepEqual([many.unreadable!.count, many.unreadable!.values.length, many.unreadable!.values[19].value], [30, 20, "x19"]);
  // Nothing to leave out.
  assert.deepEqual((await importing([{ title: "Gut", n: 1 }], { skipUnreadable: true })).unreadable, { count: 0, values: [] });
});

test("the app's question names what the server would refuse", async () => {
  const { csvImporter } = await import("../lib/database-csv");
  const { unreadValues } = await import("../lib/import-unread");
  const fields = [
    { id: "title", name: "Name", type: "text" },
    { id: "n", name: "Betrag", type: "number" },
    { id: "stars", name: "Note", type: "number", rollupDisplay: "rating" },
    { id: "d", name: "Datum", type: "date" },
    { id: "c", name: "Ok", type: "checkbox" },
  ] as Parameters<typeof csvImporter>[0];
  const file = [
    { Name: "A", Betrag: "1.234,56", Note: "3", Datum: "2026-11-02", Ok: "ja" },
    { Name: "B", Betrag: "", Note: "", Datum: "", Ok: "" },
    { Name: "C", Betrag: "k. A.", Note: "99", Datum: "bald", Ok: "vielleicht" },
  ];
  const records = file.map(csvImporter(fields, fields, { untitled: "", unavailable: "" }, file));
  assert.deepEqual(unreadValues(fields, records), {
    count: 4,
    values: [
      { index: 2, field: "n", name: "Betrag", value: "k. A." },
      { index: 2, field: "stars", name: "Note", value: "99" },
      { index: 2, field: "d", name: "Datum", value: "bald" },
      { index: 2, field: "c", name: "Ok", value: "vielleicht" },
    ],
  });
});
