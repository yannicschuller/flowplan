// #963: "Zeiterfassung-Knopf zeigen" in a view's settings puts ▶️/⏹️ on
// every record of a table, list, board or gallery. The setting is kept with
// the view; the button starts and stops the record's timer with the
// record's commands (time.start / time.stop) and their rules – one running
// timer per person, only for people who may change the record and the time
// property – and GET /api/time-entries/running tells the buttons where my
// timer runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rejectionStatus } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, View } from "../modules/shared/types";
import type { JsonValue } from "../modules/shared/json-value";
import { z } from "zod";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-view-timer-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const { runningTimer } = await import("../modules/timetracking/time-tracking");
const { viewTimerField, timerButtonShown } = await import("../modules/databases/view-timer");
const { clockText } = await import("../modules/shared/durations");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
type Result = Record<string, JsonValue | undefined> & { id: string };
const owner = await account("Olga"),
  editor = await account("Eddi"),
  viewer = await account("Vera");
const wid = await createWorkspace(owner.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const act = async <Input extends { action: string }>(input: Input, as = owner) => (await api.command(as, input)) as Result;
const status = async <Result>(fn: () => Result) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return rejectionStatus(e) ?? "Missing rejection status";
  }
};
const team = (await act({ action: "space.create", workspaceId: wid, name: "Team" })).id;
const db = (await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Aufgaben", kind: "database", databaseKind: "empty" })).id;
const d = await api.database(db);
const fields: Field[] = [
  ...d.fields,
  { id: "spent", name: "Aufwand", type: "time" },
  { id: "billable", name: "Abrechenbar", type: "time", access: { write: "owners" } },
  { id: "note", name: "Notiz", type: "text" },
];
const views: View[] = [
  { id: "board", name: "Board", type: "board", filters: [], sorts: [] },
  { id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] },
];
await act({ action: "database.update", pageId: db, version: d.version, views, fields });
const a = (await act({ action: "row.create", pageId: db, cells: { [d.fields[0].id]: "A" } })).id;
const b = (await act({ action: "row.create", pageId: db, cells: { [d.fields[0].id]: "B" } })).id;

test("the view setting is kept with the view and checked", async () => {
  const now = await api.database(db);
  const next = now.views.map((v) => (v.id === "board" ? { ...v, timerField: "spent" } : v));
  await act({ action: "database.update", pageId: db, version: now.version, views: next, fields: now.fields });
  const saved = await api.database(db);
  assert.equal(saved.views.find((v) => v.id === "board")!.timerField, "spent");
  // Off by default.
  assert.equal(saved.views.find((v) => v.id === "table")!.timerField, undefined);
  assert.equal(viewTimerField(saved.views.find((v) => v.id === "board")!, saved.fields)?.id, "spent");
  assert.equal(viewTimerField(saved.views.find((v) => v.id === "table")!, saved.fields), undefined);
  // Not a time property, or a layout without the button: no button.
  assert.equal(viewTimerField({ type: "board", timerField: "note" }, saved.fields), undefined);
  assert.equal(viewTimerField({ type: "board", timerField: "gone" }, saved.fields), undefined);
  assert.equal(viewTimerField({ type: "calendar", timerField: "spent" }, saved.fields), undefined);
  for (const type of ["table", "list", "gallery"] as const) assert.equal(viewTimerField({ type, timerField: "spent" }, saved.fields)?.id, "spent");
  // Turned off again.
  const off = saved.views.map((v) => (v.id === "board" ? { ...v, timerField: undefined } : v));
  await act({ action: "database.update", pageId: db, version: saved.version, views: off, fields: saved.fields });
  assert.equal((await api.database(db)).views.find((v) => v.id === "board")!.timerField, undefined);
  const latest = await api.database(db);
  await assert.rejects(
    async () => await act({ action: "database.update", pageId: db, version: latest.version, views: latest.views.map((v) => ({ ...v, timerField: "x".repeat(501) })), fields: latest.fields }),
    /timerField/,
  );
});

test("the button starts and stops the record's timer: one per person", async () => {
  assert.equal(await runningTimer(editor), null);
  await act({ action: "time.start", pageId: db, rowId: a, fieldId: "spent" }, editor);
  const first = await runningTimer(editor);
  assert.deepEqual({ ...first, start: 0 }, { pageId: db, rowId: a, fieldId: "spent", start: 0 });
  // Someone else's timer is not mine.
  assert.equal(await runningTimer(owner), null);
  // ▶️ on another record stops the first timer.
  await act({ action: "time.start", pageId: db, rowId: b, fieldId: "spent" }, editor);
  assert.equal((await runningTimer(editor))?.rowId, b);
  assert.equal((await one<{ n: number }>(`SELECT count(*) n FROM time_entries WHERE user_id=? AND "end" IS NULL`, editor.id))!.n, 1);
  // ⏹️ stops it; the total lands in the property.
  await act({ action: "time.stop", pageId: db, rowId: b, fieldId: "spent" }, editor);
  assert.equal(await runningTimer(editor), null);
  const cells = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", b))!.cells);
  z.number().parse(cells.spent);
});

test("only people who may track time on the record get and use the button", async () => {
  // Readers of the database: no button, and the command refuses.
  assert.equal(timerButtonShown({ editable: false, fieldId: "spent" }), false);
  assert.equal(await status(() => act({ action: "time.start", pageId: db, rowId: a, fieldId: "spent" }, viewer)), 403);
  // A time property only owners write: no button for the editor, refused.
  const readOnly = ((await api.pageData(editor, db, { presence: false })) as { readOnlyFields?: string[] }).readOnlyFields;
  assert.deepEqual(readOnly, ["billable"]);
  assert.equal(timerButtonShown({ editable: true, readOnlyFields: readOnly, fieldId: "billable" }), false);
  assert.equal(timerButtonShown({ editable: true, readOnlyFields: readOnly, fieldId: "spent" }), true);
  assert.equal(await status(() => act({ action: "time.start", pageId: db, rowId: a, fieldId: "billable" }, editor)), 403);
  // A record the person may only read, and a locked database: no button.
  assert.equal(timerButtonShown({ editable: true, rowRole: "viewer", fieldId: "spent" }), false);
  assert.equal(timerButtonShown({ editable: true, locked: true, fieldId: "spent" }), false);
  // The owner may.
  await act({ action: "time.start", pageId: db, rowId: a, fieldId: "billable" });
  assert.equal((await runningTimer(owner))?.fieldId, "billable");
  // A running timer on a property I can no longer read is not shown.
  await run("UPDATE time_entries SET user_id=? WHERE user_id=? AND \"end\" IS NULL", editor.id, owner.id);
  const fieldsNow = (await api.database(db)).fields.map((f) => (f.id === "billable" ? { ...f, access: { read: "owners", write: "owners" } } : f));
  const dbNow = await api.database(db);
  await act({ action: "database.update", pageId: db, version: dbNow.version, views: dbNow.views, fields: fieldsNow });
  assert.equal(await runningTimer(editor), null);
});

test("the elapsed time of the running button", () => {
  assert.equal(clockText(0), "0:00:00");
  assert.equal(clockText(3909), "1:05:09");
  assert.equal(clockText(-5), "0:00:00");
});
