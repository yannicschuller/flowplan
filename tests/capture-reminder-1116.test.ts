// #1116: quick capture reads the reminder shorthand of My tasks ("!",
// "!30m", "!1h", "!1d", modules/tasks/task-reminder-parse.ts) for a task – as a chip
// in the preview and as a reminder of the capturing person on saving. A
// note keeps its text.
import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../modules/shared/types";
import type { JsonValue } from "../modules/shared/json-value";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-capture-reminder-1116-"));
process.env.FLOWPLAN_OCR = "0";
delete process.env.WHISPER_URL;
const { id, one, all, run } = await import("../modules/platform/db");
const { command, bootstrap, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { quickReminder } = await import("../modules/tasks/task-reminder-parse");
const D = await import("../modules/capture/desktop-capture");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Rem Owner", "rem-owner@example.test");
const O: Identity = { id: uid, name: "Rem Owner", email: "rem-owner@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(O.id, "Rem");
const sid = (await bootstrap(O, wid)).spaces[0].id;
const en = <T>(fn: () => T) => withContentLocale("en", fn);
const TODAY = new Date().toISOString().slice(0, 10);
const shift = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const TOMORROW = shift(1);
const page = async (title: string) => createdResult(await command(O, { action: "page.create", workspaceId: wid, spaceId: sid, title, kind: "document" })).id;
const notes = await page("Notes");
const dbId = createdResult(await command(O, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title: "Backlog" })).id;
{
  const current = await database(dbId);
  const fields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "due", name: "Due", type: "date" },
    { id: "done", name: "Done", type: "checkbox" },
  ];
  await command(O, { action: "database.update", pageId: dbId, version: current.version, fields, views: current.views });
}
const preview = (body: Record<string, JsonValue>) => en(() => D.capturePreview(O, { targetId: notes, today: TODAY, locale: "en", ...body }));
const save = (body: Record<string, JsonValue>) => en(() => D.desktopCaptureSave(O, { today: TODAY, timeZone: "Europe/Berlin", locale: "en", dueToday: false, ...body }));
const html = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
const reminders = (pageId: string) => all<{ row_id: string | null; note: string; time_zone: string; at: number; user_id: string }>("SELECT row_id,note,time_zone,at,user_id FROM page_reminders WHERE page_id=? ORDER BY created_at", pageId);
// The instant of a Berlin wall time.
const berlin = (wall: string) => {
  const guess = Date.parse(`${wall}:00Z`);
  const offset = new Date(guess).toLocaleString("sv-SE", { timeZone: "Europe/Berlin" }).replace(" ", "T").slice(0, 16);
  return guess - (Date.parse(`${offset}:00Z`) - guess);
};

test("preview of a task: the reminder as a chip, the token out of the title – as My tasks reads it", async () => {
  const p = await preview({ text: "Call Anna tomorrow 3pm !30m", task: true });
  assert.equal(p.title, "Call Anna");
  const chip = p.chips.find((c) => c.kind === "reminder")!;
  assert.ok(chip, "a reminder chip");
  assert.equal(chip.raw, "!30m");
  assert.equal(chip.at, `${TOMORROW}T14:30`);
  assert.equal(chip.offset, 30);
  assert.equal(chip.applies, true);
  assert.equal(chip.field?.id, "reminder");
  // #1121: a bell, not a property type's icon.
  assert.equal(chip.type, "reminder");
  assert.equal("Call Anna tomorrow 3pm !30m".slice(chip.start, chip.end), "!30m");
  // The same moment My tasks' "Add a task" computes.
  assert.equal(quickReminder("Call Anna tomorrow 3pm !30m", { today: TODAY, locale: "en" })!.wall, chip.at);
  // The date chip keeps its place.
  const date = p.chips.find((c) => c.kind === "date")!;
  assert.equal("Call Anna tomorrow 3pm !30m".slice(date.start, date.end), "tomorrow 3pm");
  assert.equal(date.type, "date");
  // "!" alone: at the due time; "!1d": a day before; no time: from 09:00.
  assert.equal((await preview({ text: "Standup tomorrow 9:15 !", task: true })).chips.find((c) => c.kind === "reminder")?.at, `${TOMORROW}T09:15`);
  assert.equal((await preview({ text: "Rent tomorrow !1d", task: true })).chips.find((c) => c.kind === "reminder")?.at, `${TODAY}T09:00`);
});

test("preview: a note, no date, a removed chip or a priority – the text stays", async () => {
  const note = await preview({ text: "Call Anna tomorrow 3pm !30m", task: false });
  assert.ok(!note.chips.some((c) => c.kind === "reminder"), "a note: no reminder");
  assert.equal(note.title, "Call Anna tomorrow 3pm !30m", "a note keeps its text");
  const undated = await preview({ text: "Call Anna !30m", task: true });
  assert.ok(!undated.chips.some((c) => c.kind === "reminder"), "no date to count from");
  assert.equal(undated.title, "Call Anna !30m");
  // The older apps' "due today": counts from today.
  assert.equal((await preview({ text: "Call Anna !", task: true, dueToday: true })).chips.find((c) => c.kind === "reminder")?.at, `${TODAY}T09:00`);
  const kept = await preview({ text: "Call Anna tomorrow 3pm !30m", task: true, literal: ["reminder:!30m"] });
  assert.ok(!kept.chips.some((c) => c.kind === "reminder"));
  assert.equal(kept.title, "Call Anna !30m");
  // "!!" and "!high" stay the priority, "Hello!" text.
  const prio = await preview({ text: "Hello! tomorrow !! ", task: true });
  assert.ok(!prio.chips.some((c) => c.kind === "reminder"));
});

test("saving a task into a page: the reminder for the capturing person, noted with the task's text", async () => {
  const saved = await save({ targetId: notes, text: "Call Anna tomorrow 3pm !30m", task: true });
  assert.equal(saved.kind, "append");
  assert.equal(saved.title, "Call Anna");
  assert.doesNotMatch(await html(notes), /!30m/);
  const list = await reminders(notes);
  assert.equal(list.length, 1);
  assert.equal(list[0].note, "Call Anna");
  assert.equal(list[0].user_id, O.id);
  assert.equal(list[0].time_zone, "Europe/Berlin");
  assert.equal(Number(list[0].at), berlin(`${TOMORROW}T14:30`));
  assert.equal(Date.parse(String(saved.reminder)), Number(list[0].at), "the answer says when");
  const task = await one<{ text: string; due: string }>("SELECT text,due FROM doc_tasks WHERE page_id=? AND text=?", notes, "Call Anna");
  assert.equal(task?.due, TOMORROW);
});

test("saving a note: the text as typed, no reminder; a moment that passed sets none", async () => {
  const other = await page("Other");
  const saved = await save({ targetId: other, text: "Idea tomorrow !30m", task: false });
  assert.match(await html(other), /Idea tomorrow !30m/);
  assert.equal(saved.reminder, undefined);
  assert.equal((await reminders(other)).length, 0);
  // Yesterday is past: the task is saved, its reminder not.
  const past = await save({ targetId: other, text: `Old ${shift(-1)} !`, task: true });
  assert.equal(past.reminder, null);
  assert.equal((await reminders(other)).length, 0);
  // Without parsing the text stays as typed.
  await save({ targetId: other, text: "Literal tomorrow !", task: true, parse: false });
  assert.match(await html(other), /Literal tomorrow !/);
  assert.equal((await reminders(other)).length, 0);
});

test("saving a task into a database: the record's reminder", async () => {
  // An offset the date property's reminder menu lacks (#1136): an ordinary
  // reminder of the record, as before.
  const saved = await save({ targetId: dbId, text: "Ship release tomorrow 10:00 !45m", task: true });
  assert.equal(saved.kind, "record");
  const row = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", saved.rowId!);
  assert.equal(JSON.parse(row!.cells).title, "Ship release");
  const list = await reminders(dbId);
  assert.deepEqual(list.map((r) => [r.row_id, r.note]), [[saved.rowId, "Ship release"]]);
  assert.equal(Number(list[0].at), berlin(`${TOMORROW}T09:15`));
  // #1136: a record is the task without "As a task" too – "!1h" reminds of
  // its date property (tests/capture-reminder-1136.test.ts).
  const note = await save({ targetId: dbId, text: "Note tomorrow 10:00 !1h", task: false });
  assert.equal(JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", note.rowId!))!.cells).title, "Note");
  assert.equal((await reminders(dbId)).length, 1);
  assert.ok(await one("SELECT 1 FROM date_reminders WHERE row_id=? AND field_id='due' AND offset_minutes=60", note.rowId!));
});
