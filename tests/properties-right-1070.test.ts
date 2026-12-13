// Properties right of the text (#1070): recordLayout.properties, "top"
// (above the record's text, the default as before) or "side" (a sticky,
// collapsible column right of it where the record is wide enough). Stored
// with the database's record layout – no new column – validated on the
// server, kept by copies and followed by shared records; the column's fold
// is kept per device (modules/databases/record-side-column.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-properties-right-"));
const { id, run } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const {
  recordLayoutSchema,
  parseRecordLayout,
  defaultRecordLayout,
  cleanRecordLayout,
  recordPropertiesPlaces,
  propertiesBeside,
  recordTooNarrowForSide,
  RECORD_SIDE_MIN_WIDTH,
  RECORD_SIDE_COLUMN,
} = await import("../modules/database-model/record-layout");
const { recordPropertiesPlace } = await import("../modules/publishing/record-share");
const { readFoldedSideColumns, sideColumnFolded, writeSideColumnFolded, SIDE_COLUMN_KEY, MAX_FOLDED_SIDE_COLUMNS } = await import("../modules/databases/record-side-column");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const me = await user("me");
const wid = await createWorkspace(me.id, "Properties right"),
  boot = await bootstrap(me, wid);
const act = async <Input extends { action: string }>(body: Input): Promise<any> => await command(me, body);
const create = async (title: string) =>
  createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title })).id;
const layout = async (pageId: string) => (await database(pageId)).recordLayout!;

test("the schema defaults to top, takes top and side and refuses anything else", () => {
  assert.deepEqual([...recordPropertiesPlaces], ["top", "side"]);
  assert.equal(defaultRecordLayout.properties, "top");
  assert.equal(recordLayoutSchema.parse({}).properties, "top");
  // A layout stored before #1070 reads as before.
  assert.equal(parseRecordLayout(JSON.stringify({ open: "full", hideEmpty: false, hidden: [], subpages: "top" })).properties, "top");
  assert.equal(recordLayoutSchema.parse({ properties: "side" }).properties, "side");
  for (const bad of ["right", "SIDE", "left", "", 1, null, true]) assert.equal(recordLayoutSchema.safeParse({ properties: bad }).success, false, String(bad));
  // A broken stored value never breaks the record page.
  assert.equal(parseRecordLayout(JSON.stringify({ properties: "middle" })).properties, "top");
  // Round trip through JSON, and the cleaning keeps it.
  const side = recordLayoutSchema.parse({ properties: "side", subpages: "top" });
  assert.deepEqual(parseRecordLayout(JSON.stringify(side)), side);
  assert.equal(cleanRecordLayout(side, [{ id: "title" }]).properties, "side");
});

test("the column stands beside the text only where there is room", () => {
  assert.equal(propertiesBeside("side", {}), true);
  assert.equal(propertiesBeside("top", {}), false);
  assert.equal(propertiesBeside(undefined, {}), false);
  // Phones and the side panel keep the properties above the text.
  assert.equal(propertiesBeside("side", { phone: true }), false);
  assert.equal(propertiesBeside("side", { panel: true }), false);
  // The record's width: the column and its gap leave the text at least
  // about 640 px.
  assert.ok(RECORD_SIDE_MIN_WIDTH - RECORD_SIDE_COLUMN - 24 >= 620);
  assert.equal(recordTooNarrowForSide(RECORD_SIDE_MIN_WIDTH), false);
  assert.equal(recordTooNarrowForSide(RECORD_SIDE_MIN_WIDTH + 400), false);
  assert.equal(recordTooNarrowForSide(RECORD_SIDE_MIN_WIDTH - 1), true);
  assert.equal(recordTooNarrowForSide(0), true);
  assert.equal(recordTooNarrowForSide(Number.NaN), true);
});

test("the column's fold is kept per database on this device", () => {
  const map = new Map<string, string>();
  const store = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
  assert.deepEqual(readFoldedSideColumns(store), []);
  assert.equal(sideColumnFolded("db1", store), false);
  writeSideColumnFolded("db1", true, store);
  writeSideColumnFolded("db2", true, store);
  writeSideColumnFolded("db1", true, store);
  assert.deepEqual(readFoldedSideColumns(store), ["db2", "db1"]);
  assert.equal(sideColumnFolded("db1", store), true);
  assert.equal(sideColumnFolded("db3", store), false);
  writeSideColumnFolded("db2", false, store);
  writeSideColumnFolded("db1", false, store);
  // Open again everywhere: nothing left behind.
  assert.equal(map.has(SIDE_COLUMN_KEY), false);
  // Unreadable or foreign values count as none.
  for (const raw of ["{", "42", '{"a":1}', "null"]) {
    map.set(SIDE_COLUMN_KEY, raw);
    assert.deepEqual(readFoldedSideColumns(store), [], raw);
  }
  map.set(SIDE_COLUMN_KEY, JSON.stringify(["ok", 3, "", null, "ok"]));
  assert.deepEqual(readFoldedSideColumns(store), ["ok"]);
  // At most MAX_FOLDED_SIDE_COLUMNS, the oldest dropped first.
  map.delete(SIDE_COLUMN_KEY);
  for (let i = 0; i <= MAX_FOLDED_SIDE_COLUMNS; i++) writeSideColumnFolded(`db${i}`, true, store);
  const kept = readFoldedSideColumns(store);
  assert.equal(kept.length, MAX_FOLDED_SIDE_COLUMNS);
  assert.equal(kept.includes("db0"), false);
  assert.equal(kept.at(-1), `db${MAX_FOLDED_SIDE_COLUMNS}`);
  // No storage at all (private mode, server): open, and no error.
  assert.equal(sideColumnFolded("db1", null), false);
  writeSideColumnFolded("db1", true, null);
  const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); }, removeItem: () => {} };
  assert.equal(sideColumnFolded("db1", broken), false);
  writeSideColumnFolded("db1", true, broken);
});

test("the server stores it per database, refuses unknown values and shared records follow it", async () => {
  const pageId = await create("Scenes");
  const other = await create("Characters");
  assert.equal((await layout(pageId)).properties, "top");
  assert.equal(await recordPropertiesPlace(pageId), "top");
  const saved = await act({ action: "database.recordLayout", pageId, layout: { ...(await layout(pageId)), properties: "side" } });
  assert.equal(saved.properties, "side");
  assert.equal((await layout(pageId)).properties, "side");
  assert.equal(await recordPropertiesPlace(pageId), "side");
  // Only this database.
  assert.equal((await layout(other)).properties, "top");
  await assert.rejects(async () => await act({ action: "database.recordLayout", pageId, layout: { ...(await layout(pageId)), properties: "right" } }));
  assert.equal((await layout(pageId)).properties, "side");
  // Other settings stay what they were when only this one changes, and
  // the other way round.
  await act({ action: "database.recordLayout", pageId, layout: { ...(await layout(pageId)), open: "full", subpages: "top" } });
  assert.deepEqual({ ...(await layout(pageId)) }, { ...defaultRecordLayout, open: "full", subpages: "top", properties: "side" });
  // Duplicating the database keeps it.
  const copy = createdResult(await act({ action: "page.duplicate", pageId })).id;
  assert.equal((await layout(copy)).properties, "side");
  // Back above the text.
  await act({ action: "database.recordLayout", pageId, layout: { ...(await layout(pageId)), properties: "top" } });
  assert.equal(await recordPropertiesPlace(pageId), "top");
});

test("printing and narrow records keep the properties above the text", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /:is\(\.print-view, \.row-detail\[data-narrow\]\) \.row-columns\.properties-side \{\s*display: block;/);
  assert.match(css, /@media print \{\s*\.row-columns\.properties-side \{\s*display: block;/);
  // The folded column hides the properties only on screen, beside the text.
  assert.match(css, /@media screen \{\s*body:not\(\.print-view\) \.row-detail:not\(\[data-narrow\]\) \.row-columns\.side-folded/);
  // Shared records: a column only on wide screens.
  assert.match(css, /@media screen and \(min-width: 1100px\) \{\s*\.public-page:not\(\.public-wide\):has\(> \.public-record-columns\)/);
});
