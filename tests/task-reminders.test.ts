// Reminders of tasks in My tasks (#973, modules/tasks/task-reminder-parse.ts): the
// "!" shorthand of "Aufgabe hinzufügen …" and the bell, both on the
// ordinary reminders of pages and records (modules/notifications/page-reminders.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-task-reminders-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { myTasks } = await import("../modules/tasks/doc-tasks");
const { reminderToken, withoutReminder, reminderWallTime, quickReminder, isTaskReminder, BELL_OFFSETS } = await import("../modules/tasks/task-reminder-parse");

test("the token: '!' on its own or with 30m/1h/1d – never inside words, addresses or as priority", () => {
  assert.deepEqual(reminderToken("Meeting morgen 09:00 !"), { offset: 0, start: 21, end: 22, raw: "!" });
  assert.equal(reminderToken("! Anruf")?.offset, 0);
  assert.equal(reminderToken("Anruf !30m morgen")?.offset, 30);
  assert.equal(reminderToken("Anruf !1h")?.offset, 60);
  assert.equal(reminderToken("Anruf !1d")?.offset, 1440);
  assert.equal(reminderToken("Anruf !2D")?.offset, 2880);
  for (const text of ["Hallo!", "Was?! morgen", "a!b", "https://example.com/!", "siehe x.de/!30m", "!! dringend", "!!! sofort", "!1 wichtig", "!hoch morgen", "!p1", "!30", "!30x", "!8d", "Preis 5! gut"])
    assert.equal(reminderToken(text), null, text);
  assert.equal(withoutReminder("Meeting ! morgen", reminderToken("Meeting ! morgen")!), "Meeting morgen");
});

test("the moment: the due time, else 09:00, minus the offset", () => {
  assert.equal(reminderWallTime("2027-03-04", 0), "2027-03-04T09:00");
  assert.equal(reminderWallTime("2027-03-04T14:30", 30), "2027-03-04T14:00");
  assert.equal(reminderWallTime("2027-03-04", 1440), "2027-03-03T09:00");
  assert.equal(reminderWallTime("2027-03-01T00:30", 60), "2027-02-28T23:30");
  assert.equal(reminderWallTime(null, 0), null);
  assert.deepEqual([...BELL_OFFSETS], [0, 10, 60, 1440]);
  const q = quickReminder("Meeting morgen 09:00 !", { today: "2027-03-04", locale: "de" })!;
  assert.deepEqual([q.text, q.wall, q.offset], ["Meeting morgen 09:00", "2027-03-05T09:00", 0]);
  assert.equal(quickReminder("Meeting tomorrow 3pm !1h", { today: "2027-03-04", locale: "en" })?.wall, "2027-03-05T14:00");
  assert.equal(quickReminder("Steuer !1d", { today: "2027-03-04", due: "2027-03-10" })?.wall, "2027-03-09T09:00");
  // No date: no reminder, the "!" stays text.
  assert.equal(quickReminder("Einfach so !", { today: "2027-03-04" }), null);
  assert.equal(isTaskReminder({ note: " Meeting " }, "Meeting"), true);
  assert.equal(isTaskReminder({ note: "Meeting" }, "Meeting 2"), false);
});

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const anna = await person("Anna");
const ben = await person("Ben");
const carl = await person("Carl");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, ben.id, "viewer");
await bootstrap(anna, wid);
const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

test("quick add: '!' sets a reminder at the due time with the task's text as its note", async () => {
  const today = day(0);
  const taskResult = z.object({ pageId: z.string(), reminder: z.string().nullish() });
  const added = taskResult.parse(await command(anna, { action: "task.add", workspaceId: wid, text: "Meeting morgen 09:00 !", today, locale: "de", zone: "Europe/Berlin" }));
  const [task] = (await myTasks(anna, wid)).filter((t) => t.pageId === added.pageId);
  assert.equal(task.text, "Meeting");
  assert.equal(task.due, day(1));
  const stored = (await one<{ at: number; note: string; time_zone: string }>("SELECT at,note,time_zone FROM page_reminders WHERE user_id=? AND page_id=?", anna.id, added.pageId))!;
  assert.equal(stored.note, "Meeting");
  assert.equal(stored.time_zone, "Europe/Berlin");
  const local = new Date(Number(stored.at)).toLocaleString("sv-SE", { timeZone: "Europe/Berlin" }).slice(0, 16);
  assert.equal(local, `${day(1)} 09:00`);
  assert.equal(added.reminder, new Date(Number(stored.at)).toISOString());
  // "!1h": an hour before.
  await command(anna, { action: "task.add", workspaceId: wid, text: "Zahnarzt übermorgen 15:00 !1h", today, locale: "de", zone: "Europe/Berlin" });
  const second = (await one<{ at: number }>("SELECT at FROM page_reminders WHERE user_id=? AND note=?", anna.id, "Zahnarzt"))!;
  assert.equal(new Date(Number(second.at)).toLocaleString("sv-SE", { timeZone: "Europe/Berlin" }).slice(0, 16), `${day(2)} 14:00`);
  // Without a date the "!" stays text and nothing is set.
  const plain = taskResult.parse(await command(anna, { action: "task.add", workspaceId: wid, text: "Ohne Datum !", today, locale: "de" }));
  assert.equal(plain.reminder, undefined);
  // A moment already past: no reminder, the answer says so. Yesterday in
  // UTC, the reminder's zone: today's 00:01 is still ahead in the first
  // minute of the UTC day, and the device's day can be ahead of UTC.
  const utcYesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const past = taskResult.parse(await command(anna, { action: "task.add", workspaceId: wid, text: "Früher heute 00:01 !", today: utcYesterday, locale: "de", zone: "UTC" }));
  assert.equal(past.reminder, null);
});

test("the bell's reminders: one's own, readers too, never someone without access", async () => {
  const page = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: (await bootstrap(anna, wid)).spaces[0].id, title: "Projekt", kind: "document" })).id;
  const at = new Date(Date.now() + 86_400_000).toISOString();
  const set = (user: Identity) => command(user, { action: "pageReminder.set", pageId: page, rowId: null, at, timeZone: "UTC", note: "Bericht @Ben" });
  const mine = z.object({ reminder: z.object({ id: z.string(), note: z.string() }) }).parse(await set(ben));
  assert.equal(mine.reminder.note, "Bericht @Ben", "a reader may remind themselves");
  await assert.rejects(set(carl), "not a member");
  // Turned off: only the person's own.
  await assert.rejects(command(anna, { action: "pageReminder.delete", id: mine.reminder.id }));
  await command(ben, { action: "pageReminder.delete", id: mine.reminder.id });
  assert.equal(await one("SELECT 1 FROM page_reminders WHERE id=?", mine.reminder.id), undefined);
});
