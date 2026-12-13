// Capturing tasks (flowplan#1032, #1034).
//
// #1032: the desktop app's "As a task" no longer makes a task due today by
// itself – the date comes only from the text ("heute", "morgen 15 Uhr",
// "today"). The app says so with `dueToday: false`; older desktop apps
// ("As a task for today") leave it out and keep today.
//
// #1034: the mobile capture sheet's chips (POST /api/mobile/capture/parse)
// show, with the sheet's target, the desktop capture's #tag, @person,
// !priority and >record as saving applies them (capture.note / capture.task
// with `parse`): @person only for someone who may open the target, >record
// only records the person may read; into a document only a task's @person.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Field, Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-capture-1032-1034-"));
process.env.FLOWPLAN_OCR = "0";
delete process.env.WHISPER_URL;
const { id, one, all, run } = await import("../modules/platform/db");
const { command, bootstrap, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { registerMobileDevice } = await import("../modules/mobile/mobile-devices");
const W = await import("../modules/mobile/mobile-widgets");
const { widgetAction } = await import("../modules/mobile/mobile-widget-actions");
const { captureDraft } = await import("../modules/tasks/task-draft-due");
const D = await import("../modules/capture/desktop-capture");
const route = await import("../app/api/mobile/capture/[action]/handler");

const en = <T>(fn: () => T) => withContentLocale("en", fn);
const TODAY = new Date().toISOString().slice(0, 10);
const shift = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

async function account(name: string, fullName = name): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, fullName, `${name}@example.test`);
  return { id: uid, name: fullName, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const O = await account("lime", "Lime");
const anna = await account("anna", "Anna Schmidt");
const bert = await account("bert", "Bert Brandt");
const session = id();
await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", session, O.id, "[]", Date.now() + 3600000);
const { deviceToken } = await registerMobileDevice(O, session, { installationId: randomUUID(), platform: "android" });
const device = (await W.widgetUser(`Bearer ${deviceToken}`))!;
const wid = await createWorkspace(O.id, "Team");
const sid = (await bootstrap(O, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, anna.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, bert.id, "editor");

async function makeDatabase(title: string, fields: Field[], spaceId = sid) {
  const pageId = createdResult(await command(O, { action: "page.create", workspaceId: wid, spaceId, kind: "database", title })).id;
  const current = await database(pageId);
  await command(O, { action: "database.update", pageId, version: current.version, fields, views: current.views });
  return pageId;
}
async function record(pageId: string, title: string, access = "inherit", by = O.id) {
  // (Records the person may not read are never matched: modules/capture/capture-fields.ts, tests/capture-fields.test.ts.)
  const rid = randomUUID();
  await run("INSERT INTO rows(id,page_id,cells,position,created_by,updated_by,access) VALUES(?,?,?,?,?,?,?)", rid, pageId, JSON.stringify({ title }), Date.now(), by, by, access);
  return rid;
}
const projects = await makeDatabase("Projects", [{ id: "title", name: "Name", type: "text" }]);
const website = await record(projects, "Website relaunch");
const shop = await record(projects, "Webshop");
const taskFields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "due", name: "Due", type: "date" },
  { id: "tags", name: "Tags", type: "multiselect", options: ["Kunde", "Intern"] },
  { id: "who", name: "Assignee", type: "person" },
  { id: "prio", name: "Priority", type: "select", options: ["High", "Medium", "Low"] },
  { id: "proj", name: "Project", type: "relation", relationPage: projects },
];
const backlog = await makeDatabase("Backlog", taskFields);
await command(O, { action: "capture.target", workspaceId: wid, pageId: backlog });
// Lime's private space: Anna and Bert may not open its pages.
const privateSpace = createdResult(await command(O, { action: "space.create", workspaceId: wid, name: "Private", private: true })).id;
const privateDb = await makeDatabase("Private tasks", taskFields, privateSpace);
const notes = createdResult(await command(O, { action: "page.create", workspaceId: wid, spaceId: sid, title: "Notes", kind: "document" })).id;
const privateNotes = createdResult(await command(O, { action: "page.create", workspaceId: wid, spaceId: privateSpace, title: "Private notes", kind: "document" })).id;
const diary = createdResult(await command(O, { action: "page.create", workspaceId: wid, spaceId: sid, title: "Diary", kind: "journal" })).id;

const cells = async (rowId: string) => z.record(z.string(), z.json()).parse(JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells));
const html = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
const lastTask = async (pageId: string) => await one<{ text: string; due: string | null }>("SELECT text,due FROM doc_tasks WHERE page_id=? ORDER BY idx DESC LIMIT 1", pageId);
const save = <Input extends { text: string }>(body: Input) => en(() => D.desktopCaptureSave(O, { today: TODAY, timeZone: "Europe/Berlin", ...body }));
const act = <Input extends { action: string }>(body: Input) => en(() => widgetAction(device, body));
const draftResponse = z.looseObject({
  title: z.string(),
  chips: z.array(z.looseObject({ kind: z.string() })),
});
async function parse(body: { text: string; targetId?: string }) {
  const response = await route.POST(
    new Request("http://localhost/api/mobile/capture/parse", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${deviceToken}` },
      body: JSON.stringify({ today: TODAY, locale: "en", ...body }),
    }),
    { params: Promise.resolve({ action: "parse" }) },
  );
  assert.equal(response.status, 200);
  const draft: unknown = await response.json();
  assert.ok(isDraft(draft));
  return draft;
}
function isDraft(value: Awaited<ReturnType<Response["json"]>>): value is z.infer<typeof draftResponse> {
  return draftResponse.safeParse(value).success;
}
const extra = (draft: z.infer<typeof draftResponse>) => draft.chips.filter((c) => !["date", "repeat", "reminder"].includes(c.kind)).map((c) => [c.kind, "label" in c ? c.label : null, "field" in c ? c.field : null]);

// ---- #1032 ----

test("desktop 'As a task' (dueToday false): no date of its own, the text's date when it names one", async () => {
  const undated = await save({ targetId: notes, text: "Read the contract", task: true, dueToday: false });
  assert.equal(undated.kind, "append");
  assert.deepEqual(await lastTask(notes), { text: "Read the contract", due: null });
  assert.doesNotMatch(await html(notes), /data-due="[^"]*"[^>]*>\s*<p>Read the contract/);
  // Multipart sends text: "false" counts, and "morgen" is the due date.
  await save({ targetId: notes, text: "Vertrag lesen morgen", task: "true", dueToday: "false", parse: "true", literal: "[]", locale: "de" });
  assert.deepEqual(await lastTask(notes), { text: "Vertrag lesen", due: shift(1) });
  await save({ targetId: notes, text: "Call the bank today", task: true, dueToday: false, locale: "en" });
  assert.deepEqual(await lastTask(notes), { text: "Call the bank", due: TODAY });
});

test("older desktop apps ('As a task for today', no dueToday): still due today", async () => {
  await save({ targetId: notes, text: "Water the plants", task: true });
  assert.deepEqual(await lastTask(notes), { text: "Water the plants", due: TODAY });
});

test("the journal and My tasks' own page: an undated task; a database record's task item without a date", async () => {
  await save({ targetId: diary, text: "Dentist", task: true, dueToday: false });
  const day = (await one<{ id: string }>("SELECT id FROM pages WHERE parent_id=? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1", diary))!.id;
  assert.deepEqual(await lastTask(day), { text: "Dentist", due: null });
  const own = z.object({ pageId: z.string() }).parse(await en(async () => await command(O, { action: "task.add", workspaceId: wid, text: "First", today: TODAY }))).pageId;
  await save({ targetId: own, text: "Backlog idea", task: false, dueToday: false });
  assert.deepEqual(await lastTask(own), { text: "Backlog idea", due: null }, "the own task page is always a task, still without a date");
  const record = await save({ targetId: backlog, text: "Plan the offsite", task: true, dueToday: false });
  assert.equal((await cells(record.rowId!)).due, undefined);
  const content = (await one<{ content: string | null }>("SELECT content FROM rows WHERE id=?", record.rowId!))!.content || "";
  assert.match(content, /data-type="taskItem"/, "a task item in the record's document");
  assert.doesNotMatch(content, /data-due=/);
});

// ---- #1034 ----

test("parse without a target: the 📅/🔁/🔔 chips alone, as before", async () => {
  const text = "Offer tomorrow #Kunde @anna !high >Website every Friday !1h";
  const body = await parse({ text });
  assert.deepEqual(body, captureDraft(text, { today: TODAY, locale: "en" }));
  assert.deepEqual(extra(body), []);
});

test("parse with a database: #tag, @person, !priority and >record as saving applies them", async () => {
  const body = await parse({ text: "Offer tomorrow #Kunde @anna !high >Website every Friday !1h", targetId: backlog });
  assert.deepEqual(
    body.chips.map((c) => c.kind),
    ["date", "repeat", "reminder", "tag", "person", "priority", "relation"],
  );
  assert.deepEqual(extra(body), [
    ["tag", "Kunde", "Tags"],
    ["person", "Anna Schmidt", "Assignee"],
    ["priority", "High", "Priority"],
    ["relation", "Website relaunch", "Project"],
  ]);
  assert.equal(body.title, "Offer");
  // ">Web" may mean two projects: no chip, the text stays.
  assert.deepEqual(extra(await parse({ text: "Call >Web", targetId: backlog })), []);
  // An option the database does not have: no chip.
  assert.deepEqual(extra(await parse({ text: "Call #Unknown", targetId: backlog })), []);
});

test("parse: @person only for someone who may open the target", async () => {
  assert.deepEqual(extra(await parse({ text: "Draft @lime", targetId: privateDb })), [["person", "Lime", "Assignee"]], "the person capturing");
  assert.deepEqual(extra(await parse({ text: "Draft @bert", targetId: privateDb })), [], "Bert cannot open the private database");
  assert.deepEqual(extra(await parse({ text: "Draft @bert", targetId: backlog })), [["person", "Bert Brandt", "Assignee"]]);
});

test("parse with a document: only a task's @person; tags, priority and records stay text", async () => {
  assert.deepEqual(extra(await parse({ text: "Call @anna tomorrow #Kunde !high >Website", targetId: notes })), [["person", "Anna Schmidt", null]]);
  assert.deepEqual(extra(await parse({ text: "Call @bert", targetId: privateNotes })), []);
});

test("parse with a target the person cannot capture into: the base chips, no error", async () => {
  const text = "Offer tomorrow #Kunde";
  assert.deepEqual(await parse({ text, targetId: randomUUID() }), captureDraft(text, { today: TODAY, locale: "en" }));
});

test("capture.task with parse into a database: tags, person, priority and the linked record saved", async () => {
  const saved = await act({ action: "capture.task", targetId: backlog, title: "Offer tomorrow #Kunde @anna !high >Website", parse: true, today: TODAY, locale: "en", zone: "Europe/Berlin" });
  const c = await cells(z.string().parse(saved.rowId));
  assert.equal(c.title, "Offer");
  assert.equal(String(c.due).slice(0, 10), shift(1));
  assert.deepEqual(c.tags, ["Kunde"]);
  assert.equal(c.who, anna.id);
  assert.equal(c.prio, "High");
  assert.deepEqual(c.proj, [website]);
  // Ambiguous and unreadable records stay text; so does someone who may not open it.
  const kept = await act({ action: "capture.task", targetId: privateDb, title: "Draft @bert >Web", parse: true, today: TODAY, locale: "en" });
  const k = await cells(z.string().parse(kept.rowId));
  assert.equal(k.title, "Draft @bert >Web");
  assert.equal(k.who, undefined);
  assert.equal(k.proj, undefined);
  assert.ok(shop);
});

test("capture.task with parse into a document: the task's assignee, other shorthand as text", async () => {
  await act({ action: "capture.task", targetId: notes, title: "Ring @anna #Kunde", parse: true, today: TODAY, locale: "en" });
  const task = await one<{ text: string; assignee: string | null }>("SELECT * FROM doc_tasks WHERE page_id=? ORDER BY idx DESC LIMIT 1", notes);
  assert.equal(task?.text, "Ring #Kunde");
  assert.ok((await all("SELECT 1 FROM doc_tasks WHERE page_id=?", notes)).length >= 1);
});
