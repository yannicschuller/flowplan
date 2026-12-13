// Titles of another type than text (#529) on the server: quick capture reads
// a typed date or number into the title's value; record updates stay strict.
import { test } from "node:test";
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-title-input-"));
process.env.APP_URL = "https://flowplan.example.test";
const { one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Anna", "anna@example.test");
const anna: Identity = { id: uid, name: "Anna", email: "anna@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(anna.id, "Team");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(b: Input) => await command(anna, { workspaceId: wid, ...b });
async function databaseWithTitle(title: Field) {
  const pageId = String(createdResult(await act({ action: "page.create", spaceId: space, title: `DB ${title.type}`, kind: "database" })).id);
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([title]), pageId);
  return pageId;
}
function captureId(result: Awaited<ReturnType<typeof command>>) {
  assert.ok(result instanceof Object && "rowId" in result);
  return z.string().parse(result.rowId);
}
const row = async (rowId: string) => {
  const r = (await one<{ cells: string; content: string; version: number }>("SELECT cells,content,version FROM rows WHERE id=?", String(rowId)))!;
  const cells: { title?: string | number } = JSON.parse(r.cells);
  return { cells, content: r.content || "", version: r.version };
};

test("quick capture into a database with a date title takes the date", async () => {
  const pageId = await databaseWithTitle({ id: "title", name: "Tag", type: "date" });
  const ok = await act({ action: "capture.record", pageId, title: "23.11.2026", text: "Notiz zum Tag" });
  assert.equal((await row(captureId(ok))).cells.title, "2026-11-23");
  // Not a date: no title, the text keeps what was typed.
  const bad = await act({ action: "capture.record", pageId, title: "Quatsch" });
  const stored = await row(captureId(bad));
  assert.equal(stored.cells.title, undefined);
  assert.match(stored.content, /Quatsch/);
});

test("quick capture into a database with a number title takes the number", async () => {
  const pageId = await databaseWithTitle({ id: "title", name: "Gewicht", type: "number", unit: "kg" });
  const ok = await act({ action: "capture.record", pageId, title: "12,5 kg" });
  assert.equal((await row(captureId(ok))).cells.title, 12.5);
});

test("a date title is saved as its value; a localized text stays refused", async () => {
  const pageId = await databaseWithTitle({ id: "title", name: "Tag", type: "date" });
  const created = createdResult(await act({ action: "row.create", pageId, cells: {} }));
  await assert.rejects(
    async () => await act({ action: "row.update", pageId, rowId: created.id, version: (await row(created.id)).version, cells: { title: "23.11.2026" } }),
    /Ungültiges Datum/,
  );
  await act({ action: "row.update", pageId, rowId: created.id, version: (await row(created.id)).version, cells: { title: "2026-11-23" } });
  assert.equal((await row(created.id)).cells.title, "2026-11-23");
});
