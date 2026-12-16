// #1136: quick capture into a database reads the reminder shorthand ("!",
// "!30m", #1116) with "As a task" or without – a record is the task – and
// sets the reminder of the date property the text's date went into, the one
// "Reminder (Start)" in the record's properties sets (modules/databases/date-reminders.ts).
// An offset that menu lacks stays an ordinary reminder of the record; the
// priority shorthand ("!!", "!1", "!high") stays the priority.
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../modules/shared/types";
import type { JsonValue } from "../modules/shared/json-value";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-capture-reminder-1136-"));
process.env.FLOWPLAN_OCR = "0";
delete process.env.WHISPER_URL;
const { id, one, all, run } = await import("../modules/platform/db");
const { command, bootstrap, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { listDateReminders } = await import("../modules/databases/date-reminders");
const D = await import("../modules/capture/desktop-capture");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Rec Owner", "rec-owner@example.test");
const O: Identity = { id: uid, name: "Rec Owner", email: "rec-owner@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(O.id, "Rec");
const sid = (await bootstrap(O, wid)).spaces[0].id;
const en = <T>(fn: () => T) => withContentLocale("en", fn);
const TODAY = new Date().toISOString().slice(0, 10);
const TOMORROW = (() => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
})();
async function makeDatabase(title: string, fields: Field[]) {
  const pageId = createdResult(await command(O, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title })).id;
  const current = await database(pageId);
  await command(O, { action: "database.update", pageId, version: current.version, fields, views: current.views });
  return pageId;
}
// As in the report: a start and an end ("for 30m"), no priority property.
const tasks = await makeDatabase("Tasks", [
  { id: "title", name: "Name", type: "text" },
  { id: "start", name: "Start", type: "date" },
  { id: "end", name: "End", type: "date" },
  { id: "done", name: "Done", type: "checkbox" },
]);
// With a priority select: "!!" and "!high" fill it, "!" reminds.
const prio = await makeDatabase("Prio", [
  { id: "title", name: "Name", type: "text" },
  { id: "due", name: "Due", type: "date" },
  { id: "priority", name: "Priority", type: "select", options: ["Urgent", "High", "Medium", "Low"] },
]);
const preview = (body: Record<string, JsonValue | undefined>) => en(() => D.capturePreview(O, { today: TODAY, locale: "en", ...body }));
const save = (body: Record<string, JsonValue | undefined>) => en(() => D.desktopCaptureSave(O, { today: TODAY, timeZone: "Europe/Berlin", locale: "en", dueToday: false, ...body }));
const cells = async (rowId: string) => z.record(z.string(), z.unknown()).parse(JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells));
const pageReminders = (pageId: string) => all<{ row_id: string }>("SELECT row_id FROM page_reminders WHERE page_id=?", pageId);

test("preview into a database without \"As a task\": the \"!\" is a reminder chip of the start property", async () => {
  const text = "Test tomorrow 08:00 for 30m !";
  const p = await preview({ targetId: tasks, text, task: false });
  assert.equal(p.title, "Test");
  const chip = p.chips.find((c) => c.kind === "reminder");
  assert.ok(chip, "a reminder chip (the report: none)");
  assert.equal(chip!.at, `${TOMORROW}T08:00`);
  assert.equal(chip!.offset, 0);
  assert.equal(chip!.applies, true);
  assert.equal(chip!.field?.name, "🔔 Reminder (Start)");
  assert.equal(text.slice(chip!.start, chip!.end), "!");
  // Start and end as before.
  assert.equal(p.chips.find((c) => c.kind === "date")?.field?.id, "start");
  assert.equal(p.chips.find((c) => c.kind === "end")?.field?.id, "end");
  // An offset the property's menu lacks: still a reminder, of the record.
  const odd = (await preview({ targetId: tasks, text: "Test tomorrow 08:00 !45m" })).chips.find((c) => c.kind === "reminder");
  assert.equal(odd?.field?.name, "🔔 Reminder");
  assert.equal(odd?.at, `${TOMORROW}T07:15`);
  // No date: the "!" stays text; a removed chip too.
  assert.ok(!(await preview({ targetId: tasks, text: "Test !" })).chips.some((c) => c.kind === "reminder"));
  const kept = await preview({ targetId: tasks, text, literal: ["reminder:!"] });
  assert.ok(!kept.chips.some((c) => c.kind === "reminder"));
  // (The text as typed; the space before a "!" closes up, as for a page.)
  assert.match(kept.title, /^Test ?!$/);
});

test("saving into a database without \"As a task\": the start property's reminder for the capturing person", async () => {
  const saved = await save({ targetId: tasks, text: "Test tomorrow 08:00 for 30m !", task: false });
  assert.equal(saved.kind, "record");
  const row = await cells(saved.rowId!);
  assert.equal(row.title, "Test");
  assert.ok(String(row.start).startsWith(`${TOMORROW}T`) && row.end, "start and end set");
  const list = (await listDateReminders(O, tasks)).filter((r) => r.rowId === saved.rowId);
  assert.deepEqual(list, [{ rowId: saved.rowId, fieldId: "start", offset: 0, timeZone: "Europe/Berlin" }]);
  assert.equal(Date.parse(String(saved.reminder)), Date.parse(String(row.start)), "the answer says when: the start");
  // No second, ordinary reminder of the record.
  assert.equal((await pageReminders(tasks)).length, 0);
  // "!1h" an hour before; "!1d" on a day without time: the day before at 09:00.
  const hour = await save({ targetId: tasks, text: "Call tomorrow 10:00 !1h" });
  assert.equal((await listDateReminders(O, tasks)).find((r) => r.rowId === hour.rowId)?.offset, 60);
  const later = new Date(Date.parse(`${TODAY}T00:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10);
  const day = await save({ targetId: tasks, text: `Rent ${later} !1d` });
  assert.equal((await cells(day.rowId!)).start, later);
  assert.equal((await listDateReminders(O, tasks)).find((r) => r.rowId === day.rowId)?.offset, 1440);
});

test("an offset the menu lacks, a passed moment, parse off: as before", async () => {
  const odd = await save({ targetId: tasks, text: "Odd tomorrow 08:00 !45m" });
  assert.equal((await cells(odd.rowId!)).title, "Odd");
  assert.ok(!(await listDateReminders(O, tasks)).some((r) => r.rowId === odd.rowId));
  assert.deepEqual((await pageReminders(tasks)).map((r) => r.row_id), [odd.rowId]);
  // Yesterday: the record is saved, no reminder.
  const yesterday = (() => {
    const d = new Date(`${TODAY}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  })();
  const past = await save({ targetId: tasks, text: `Old ${yesterday} !` });
  assert.equal(past.reminder, null);
  assert.ok(!(await listDateReminders(O, tasks)).some((r) => r.rowId === past.rowId));
  // Without parsing the text stays as typed.
  const literal = await save({ targetId: tasks, text: "Literal tomorrow !", parse: false });
  assert.equal((await cells(literal.rowId!)).title, "Literal tomorrow !");
  assert.ok(!(await listDateReminders(O, tasks)).some((r) => r.rowId === literal.rowId));
});

test("a priority select: \"!!\" and \"!high\" stay the priority, \"!\" reminds – both in one text", async () => {
  const p = await preview({ targetId: prio, text: "Ship tomorrow 15:00 !high !" });
  assert.equal(p.title, "Ship");
  assert.equal(p.chips.find((c) => c.kind === "priority")?.label, "High");
  assert.equal(p.chips.find((c) => c.kind === "reminder")?.field?.name, "🔔 Reminder (Due)");
  const saved = await save({ targetId: prio, text: "Ship tomorrow 15:00 !! !30m" });
  const row = await cells(saved.rowId!);
  assert.equal(row.title, "Ship");
  assert.equal(row.priority, "High");
  assert.deepEqual((await listDateReminders(O, prio)).map((r) => [r.rowId, r.fieldId, r.offset]), [[saved.rowId, "due", 30]]);
  // "!1" is priority 1, not a reminder.
  const one1 = await preview({ targetId: prio, text: "Fix tomorrow 15:00 !1" });
  assert.equal(one1.chips.find((c) => c.kind === "priority")?.label, "Urgent");
  assert.ok(!one1.chips.some((c) => c.kind === "reminder"));
});
