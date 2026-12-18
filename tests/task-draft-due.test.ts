// The due date chip of "Aufgabe hinzufügen …" in My tasks (#1024,
// modules/tasks/task-draft-due.ts): the date the text names – read as task.add reads
// it – or the first day of a repeat; nothing without either.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-draft-due-"));
const { draftDue } = await import("../modules/tasks/task-draft-due");
const { quickReminder } = await import("../modules/tasks/task-reminder-parse");
const { repeatInText } = await import("../modules/tasks/task-repeat-parse");

// 2026-12-10 is a Thursday.
const today = "2026-12-10";

test("a date in the text: the chip's day, with its time", () => {
  assert.deepEqual(draftDue("Hi Yannic! This is a task for tomorrow", { today, locale: "en" }), { date: "2026-12-11", time: null, fromRepeat: false });
  assert.deepEqual(draftDue("Bericht morgen", { today, locale: "de" }), { date: "2026-12-11", time: null, fromRepeat: false });
  assert.deepEqual(draftDue("Anruf Freitag 15:00", { today, locale: "de" }), { date: "2026-12-11", time: "15:00", fromRepeat: false });
  assert.deepEqual(draftDue("Meeting tomorrow 3pm", { today, locale: "en" }), { date: "2026-12-11", time: "15:00", fromRepeat: false });
  assert.equal(draftDue("Nur ein Gedanke", { today, locale: "de" }), null);
  assert.equal(draftDue("", { today }), null);
});

test("with a reminder and a repeat, the date is still found – the three chips agree", () => {
  const text = "Meeting morgen 09:00 jeden Freitag !1h";
  assert.deepEqual(draftDue(text, { today, locale: "de" }), { date: "2026-12-11", time: "09:00", fromRepeat: false });
  assert.ok(repeatInText(text).rule, "the repeat chip");
  assert.equal(quickReminder(text, { today, locale: "de" })?.wall, "2026-12-11T08:00", "the reminder chip");
  // A repeat alone: its first day.
  const repeat = draftDue("Blumen gießen jeden Montag", { today, locale: "de" });
  assert.deepEqual(repeat, { date: "2026-12-14", time: null, fromRepeat: true });
});

test("the chip shows the day task.add saves", async () => {
  const { run, id } = await import("../modules/platform/db");
  const { createWorkspace } = await import("../modules/workspaces/seed");
  const { command, bootstrap } = await import("../modules/api/api");
  const { myTasks } = await import("../modules/tasks/doc-tasks");
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Lime", "lime@example.test");
  const lime: Identity = { id: uid, name: "Lime", email: "lime@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const wid = await createWorkspace(uid, "Team");
  await bootstrap(lime, wid);
  for (const [text, locale] of [
    ["Steuer Freitag", "de"],
    ["Rasen mähen jeden Montag", "de"],
    ["Pay rent tomorrow !", "en"],
  ] as const) {
    const added = z.object({ pageId: z.string() }).parse(await command(lime, { action: "task.add", workspaceId: wid, text, today, locale }));
    const title = text.split(/ (Freitag|jeden|tomorrow)/)[0];
    const task = (await myTasks(lime, wid)).find((t) => t.pageId === added.pageId && t.text === title)!;
    assert.ok(task, title);
    assert.equal(task.due, draftDue(text, { today, locale })?.date, text);
  }
});

test("in 30 min, in 2 hours (#1266): the day and time from now in the device's zone, with a reminder", () => {
  const now = Date.parse("2026-12-10T21:45:00Z");
  assert.deepEqual(draftDue("Anrufen in 30 min", { today, locale: "de", zone: "Europe/Berlin", now }), { date: "2026-12-10", time: "23:15", fromRepeat: false });
  assert.deepEqual(draftDue("Call in 2 hours", { today, locale: "en", zone: "Europe/Berlin", now }), { date: "2026-12-11", time: "00:45", fromRepeat: false });
  assert.deepEqual(draftDue("Appeler dans une heure", { today, locale: "fr", zone: "Europe/Paris", now }), { date: "2026-12-10", time: "23:45", fromRepeat: false });
  // Without a zone: text, no date.
  assert.equal(draftDue("Anrufen in 30 min", { today, locale: "de" }), null);
  // "!30m" still reminds that long before the due time.
  assert.deepEqual(quickReminder("Call in 2 hours !30m", { today, locale: "en", zone: "Europe/Berlin", now }), { text: "Call in 2 hours", wall: "2026-12-11T00:15", offset: 30 });
});
