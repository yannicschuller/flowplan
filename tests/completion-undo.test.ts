// "Rückgängig" after completing a repeating record or a task in a document
// (modules/database-model/completion-undo.ts): the server puts back what the completion did –
// successor, rule, reminders, subtasks – and never removes a successor
// someone worked on.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
import type { JsonMembers } from "../modules/shared/json-value";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-completion-undo-"));
const { run, id, one, all } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { setPageReminder } = await import("../modules/notifications/page-reminders");
const { widgetAction } = await import("../modules/mobile/mobile-widget-actions");
const { pruneCompletionNotes } = await import("../modules/database-model/completion-undo");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected, not the fork's default language.
enterContentLocale("de");

const person = async (name: string): Promise<Identity> => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
};
const anna = await person("Anna");
const ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, ben.id, "viewer");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const page = async (title: string, kind: string) => createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title, kind })).id;
const NOW = Date.parse("2027-01-01T00:00:00Z");
const DUE = "2027-05-03";

// ---- Records ----
const db = await page("Aufgaben", "database");
{
  const at = (await one<{ version: number; views: string }>("SELECT version,views FROM databases WHERE page_id=?", db))!;
  await command(anna, {
    action: "database.update",
    pageId: db,
    version: at.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "In Arbeit", "Erledigt"] },
      { id: "due", name: "Fällig", type: "date" },
    ],
    views: JSON.parse(at.views),
  });
}
type Stored = { id: string; version: number; repeat: string; cells: string };
const row = async (rowId: string) => (await one<Stored>("SELECT id,version,repeat,cells FROM rows WHERE id=?", rowId))!;
const cellsOf = async (rowId: string): Promise<Record<string, string>> => JSON.parse((await row(rowId)).cells);
const named = (title: string) => all<Stored>("SELECT id,version,repeat,cells FROM rows WHERE page_id=? AND cells LIKE ?", db, `%"${title}"%`);
async function repeating(title: string, status = "In Arbeit") {
  const rowId = createdResult(await command(anna, { action: "row.create", pageId: db, cells: { title, status, due: DUE } })).id;
  await command(anna, { action: "row.repeat", pageId: db, rowId, version: (await row(rowId)).version, repeat: { freq: "weekly", interval: 1, field: "due" } });
  await command(anna, { action: "reminder.set", pageId: db, rowId, fieldId: "due", offset: 0, timeZone: "UTC" });
  const bell = (await setPageReminder(anna, { pageId: db, rowId, at: Date.parse(`${DUE}T08:00:00Z`), timeZone: "UTC", note: title }, NOW)).reminder;
  return { rowId, bell: bell.id, repeat: (await row(rowId)).repeat };
}
const complete = (rowId: string, done = true) => widgetAction(anna, { action: "task.complete", source: "row", pageId: db, rowId, done });
const undoStep = (rowId: string, status = "In Arbeit") => ({ kind: "row.cells", pageId: db, rowId, cells: { status } });
const undone = z.object({ ok: z.boolean(), reason: z.string().optional(), skipped: z.number().optional() });
const undo = async (steps: unknown[], user = anna) => undone.parse(await command(user, { action: "tasks.batch.undo", undo: steps }));
const successor = async (title: string, rowId: string) => (await named(title)).find((r) => r.id !== rowId)!;
async function restored(title: string, r: Awaited<ReturnType<typeof repeating>>, status = "In Arbeit") {
  const left = await named(title);
  assert.deepEqual(left.map((x) => x.id), [r.rowId], "one record");
  assert.equal((await cellsOf(r.rowId)).status, status);
  assert.equal(left[0].repeat, r.repeat);
  const bell = (await one<{ row_id: string; at: number }>("SELECT row_id,at FROM page_reminders WHERE id=?", r.bell))!;
  assert.deepEqual([bell.row_id, Number(bell.at)], [r.rowId, Date.parse(`${DUE}T08:00:00Z`)]);
  const date = await all<{ row_id: string; observed_value: string }>("SELECT row_id,observed_value FROM date_reminders WHERE field_id='due' AND row_id=?", r.rowId);
  assert.deepEqual(date.map((d) => d.observed_value), [DUE]);
}

test("undo of a repeating record: one open record with its rule and reminders", async () => {
  const r = await repeating("Miete");
  await complete(r.rowId);
  assert.equal((await named("Miete")).length, 2);
  await undo([undoStep(r.rowId)]);
  await restored("Miete", r);
  // Completed again, there is a successor again.
  await complete(r.rowId);
  assert.equal((await named("Miete")).length, 2);
});

test("undo of a batch does the same", async () => {
  const r = await repeating("Batch");
  const done = z.object({ undo: z.array(z.unknown()) }).parse(await command(anna, { action: "tasks.batch", items: [{ kind: "record", pageId: db, rowId: r.rowId }], op: { kind: "done" } }));
  assert.equal((await named("Batch")).length, 2);
  await undo(done.undo);
  await restored("Batch", r);
});

test("un-ticking (watch, widgets) goes back to the status from before", async () => {
  const r = await repeating("Uhr");
  await complete(r.rowId);
  await complete(r.rowId, false);
  await restored("Uhr", r);
  // Without a rule too; an open record is left as it is.
  const plain = createdResult(await command(anna, { action: "row.create", pageId: db, cells: { title: "Ohne Regel", status: "In Arbeit" } })).id;
  await complete(plain);
  await complete(plain, false);
  assert.equal((await cellsOf(plain)).status, "In Arbeit");
  await complete(plain, false);
  assert.equal((await cellsOf(plain)).status, "In Arbeit");
});

test("a successor edited meanwhile stays, the undo of that part is refused", async () => {
  const edits = {
    Eigenschaft: (next: Stored) => command(anna, { action: "row.update", pageId: db, rowId: next.id, version: next.version, cells: { due: "2027-06-01" } }),
    Kommentar: (next: Stored) => command(anna, { action: "comment.create", pageId: db, rowId: next.id, body: "Schon dran" }),
  };
  for (const [title, edit] of Object.entries(edits)) {
    const r = await repeating(title);
    await complete(r.rowId);
    const next = await successor(title, r.rowId);
    await edit(next);
    for (const attempt of [() => undo([undoStep(r.rowId)]), () => complete(r.rowId, false)])
      await assert.rejects(attempt(), (e: { status: number; message: string }) => e.status === 409 && /bearbeitet/.test(e.message));
    assert.equal((await named(title)).length, 2, title);
    assert.equal((await cellsOf(r.rowId)).status, "Erledigt");
    assert.equal((await row(r.rowId)).repeat, "");
    assert.equal((await row(next.id)).repeat, r.repeat);
    assert.equal((await one<{ row_id: string }>("SELECT row_id FROM page_reminders WHERE id=?", r.bell))!.row_id, next.id);
  }
});

test("in a batch the others are still undone, and the answer says why one was not", async () => {
  const a = await repeating("Erste"),
    b = await repeating("Zweite");
  await complete(a.rowId);
  await complete(b.rowId);
  const next = await successor("Erste", a.rowId);
  await command(anna, { action: "row.update", pageId: db, rowId: next.id, version: next.version, cells: { status: "Offen" } });
  const result = await undo([undoStep(a.rowId), undoStep(b.rowId)]);
  assert.equal(result.skipped, 1);
  assert.match(result.reason!, /bearbeitet/);
  assert.equal((await named("Erste")).length, 2);
  await restored("Zweite", b);
});

test("the server's note decides, not what the client sends; rights are checked", async () => {
  const r = await repeating("Rechte");
  await complete(r.rowId);
  await assert.rejects(undo([undoStep(r.rowId)], ben), (e: { status: number }) => e.status === 403);
  assert.equal((await named("Rechte")).length, 2);
  await undo([undoStep(r.rowId, "Offen")]);
  await restored("Rechte", r);
});

test("notes are dropped after a week", async () => {
  const r = await repeating("Alt");
  await complete(r.rowId);
  const key = `completion:row:${r.rowId}`;
  await pruneCompletionNotes();
  assert.ok(await one("SELECT 1 FROM instance_state WHERE key=?", key));
  await run("UPDATE instance_state SET value=? || substr(value,14) WHERE key=?", String(Date.now() - 8 * 86_400_000).padStart(13, "0"), key);
  await pruneCompletionNotes();
  assert.equal(await one("SELECT 1 FROM instance_state WHERE key=?", key), undefined);
});

// ---- Tasks in documents ----
const li = (text: string, attrs = "", inner = "", checked = false) => `<li data-type="taskItem" data-checked="${checked}"${attrs}><p>${text}</p>${inner}</li>`;
const ul = (...items: string[]) => `<ul data-type="taskList">${items.join("")}</ul>`;
async function document(html: string) {
  const pageId = await page("Liste", "document");
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
  await command(anna, { action: "document.sync", workspaceId: wid, pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  return pageId;
}
const htmlOf = async (pageId: string) => String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html);
const update = (pageId: string, index: number, text: string, patch: JsonMembers) => command(anna, { action: "task.update", pageId, rowId: null, index, text, ...patch });
// What My tasks sends (modules/tasks/ui/my-tasks.tsx change).
const taskSteps = (pageId: string, index: number, text: string, repeat?: string, status = "open") => {
  const where = { pageId, rowId: null, index, text };
  const back = { kind: "task.update", ...where, status, ...(!!repeat && { repeat }) };
  return repeat ? [{ kind: "task.delete", ...where, index: index + 1 }, back] : [back];
};

test("undo of a parent task: its subtasks as they were, one done before stays done", async () => {
  const pageId = await document(ul(li("Umzug", "", ul(li("Kisten"), li("Vertrag", "", "", true), li("Strom", ' data-status="progress"')))));
  const before = await htmlOf(pageId);
  await update(pageId, 0, "Umzug", { checked: true });
  assert.equal((await htmlOf(pageId)).match(/data-checked="true"/g)?.length, 4);
  await undo(taskSteps(pageId, 0, "Umzug"));
  assert.equal(await htmlOf(pageId), before);
});

test("a subtask changed after the completion keeps its new state", async () => {
  const pageId = await document(ul(li("Reise", "", ul(li("Pass"), li("Karte")))));
  await update(pageId, 0, "Reise", { checked: true });
  await update(pageId, 1, "Pass", { status: "cancelled" });
  await undo(taskSteps(pageId, 0, "Reise"));
  const rows = await all<{ text: string; status: string; checked: number }>("SELECT text,status,checked FROM doc_tasks WHERE page_id=? ORDER BY idx", pageId);
  assert.deepEqual(rows.map((r) => [r.text, Number(r.checked)]), [["Reise", 0], ["Pass", 1], ["Karte", 0]]);
});

test("undo of a recurring task with subtasks: the next one goes, rule and reminder come back", async () => {
  const rule = "weekly/1";
  const pageId = await document(ul(li("Putzen", ` data-due="${DUE}" data-repeat="${rule}"`, ul(li("Bad"), li("Küche", "", "", true))), li("Danach")));
  const before = await htmlOf(pageId);
  const at = Date.parse(`${DUE}T08:00:00Z`);
  const bell = (await setPageReminder(anna, { pageId, rowId: null, at, timeZone: "UTC", note: "Putzen" }, NOW)).reminder.id;
  await update(pageId, 0, "Putzen", { checked: true, today: DUE });
  assert.equal((await htmlOf(pageId)).match(/Putzen/g)?.length, 2);
  const when = async () => Number((await one<{ at: number }>("SELECT at FROM page_reminders WHERE id=?", bell))!.at);
  assert.notEqual(await when(), at);
  await undo(taskSteps(pageId, 0, "Putzen", rule));
  assert.equal(await htmlOf(pageId), before);
  assert.equal(await when(), at);
});

test("the next occurrence changed meanwhile: it stays, the completed one stays completed", async () => {
  const rule = "weekly/1";
  const pageId = await document(ul(li("Gießen", ` data-due="${DUE}" data-repeat="${rule}"`)));
  await update(pageId, 0, "Gießen", { checked: true, today: DUE });
  await update(pageId, 1, "Gießen", { due: "2027-07-07" });
  const before = await htmlOf(pageId);
  await assert.rejects(undo(taskSteps(pageId, 0, "Gießen", rule)), (e: { status: number; message: string }) => e.status === 409 && /bearbeitet/.test(e.message));
  assert.equal(await htmlOf(pageId), before);
});
