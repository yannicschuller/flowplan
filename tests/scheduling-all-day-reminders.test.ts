// The reminder of an all-day meeting (#1994, lib/scheduling/reminders.ts):
// the morning of the day at 9:00 or the evening before at 18:00, where each
// person is – across zones and clock changes, once per person and day, and
// right after the meeting moved or was cancelled. Every date is fixed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-day-reminders-"));
const { id, run, one, all } = await import("../lib/db");
const { command } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const meetings = await import("../lib/scheduling/meetings");
const { dayReminderAt, schedulingDueRound } = await import("../lib/scheduling/reminders");
const { setDeviceZone } = await import("../lib/user-clock");
const { ALL_DAY_REMIND } = await import("../lib/meeting-wizard");

const { morning, evening } = ALL_DAY_REMIND;
// All meetings are planned on this day; the rounds run at the time given.
const NOW = Date.parse("2031-03-01T12:00:00Z");
const at = (iso: string) => Date.parse(iso);

async function user(name: string, zone?: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.com`);
  if (zone) await setDeviceZone(uid, zone);
  return { id: uid, name, email: `${name.toLowerCase()}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const anna = await user("Anna", "Europe/Berlin"),
  ben = await user("Ben", "America/Los_Angeles"),
  // No device has reported a zone yet: the meeting's counts.
  cleo = await user("Cleo");
const wid = await createWorkspace(anna.id, "Team");
for (const p of [ben, cleo]) await run("INSERT INTO members VALUES(?,?,?)", wid, p.id, "editor");
await command(anna, { action: "workspace.modules", workspaceId: wid, turnOn: ["scheduling"] });

const plan = async (body: Record<string, unknown>) =>
  (await meetings.createMeeting(anna, { workspaceId: wid, title: "Team day", start: "2031-03-12T00:00", timeZone: "Europe/Berlin", duration: 1440, allDay: true, remindMin: morning, members: [], ...body }, NOW)) as string | { id: string };
const planned = async (body: Record<string, unknown>) => {
  const made = await plan(body);
  return typeof made === "string" ? made : made.id;
};
const change = (meetingId: string, body: Record<string, unknown>) => meetings.updateMeeting(anna, { meetingId, ...body }, NOW);
// Who is reminded in the round at `iso`; the notes are gone afterwards.
async function round(iso: string) {
  await run("DELETE FROM notifications");
  await schedulingDueRound(at(iso));
  const names = (await all<{ name: string }>("SELECT u.name FROM notifications n JOIN users u ON u.id=n.user_id WHERE n.subtype='meeting_reminder' ORDER BY u.name")).map((r) => r.name);
  return names;
}
const clear = async () => void (await run("DELETE FROM sched_meetings"));

test("the morning of the day at 9:00 and the evening before at 18:00, also when the clocks change", () => {
  // Berlin, 30 March 2031: 2:00 becomes 3:00; 26 October 2031: 3:00 becomes 2:00.
  assert.equal(dayReminderAt("2031-03-30", morning, "Europe/Berlin"), at("2031-03-30T07:00:00Z"));
  assert.equal(dayReminderAt("2031-03-30", evening, "Europe/Berlin"), at("2031-03-29T17:00:00Z"));
  assert.equal(dayReminderAt("2031-10-26", morning, "Europe/Berlin"), at("2031-10-26T08:00:00Z"));
  assert.equal(dayReminderAt("2031-10-26", evening, "Europe/Berlin"), at("2031-10-25T16:00:00Z"));
  assert.equal(dayReminderAt("2031-10-27", evening, "Europe/Berlin"), at("2031-10-26T17:00:00Z"));
  assert.equal(dayReminderAt("2031-03-01", evening, "Pacific/Kiritimati"), at("2031-02-28T04:00:00Z"));
});

test("each person in their own zone, once, and not an hour late", async () => {
  await planned({ members: [ben.id, cleo.id] });
  assert.deepEqual(await round("2031-03-12T07:59:00Z"), []);
  assert.deepEqual(await round("2031-03-12T08:00:10Z"), ["Anna", "Cleo"], "9:00 in Berlin; Cleo without a zone: the meeting's");
  assert.deepEqual(await round("2031-03-12T08:00:30Z"), [], "once");
  // 9:00 in Los Angeles is 16:00 UTC (daylight time since 9 March).
  assert.deepEqual(await round("2031-03-12T15:59:00Z"), []);
  assert.deepEqual(await round("2031-03-12T16:20:00Z"), ["Ben"], "a little late: the server was down");
  await clear();
  await planned({});
  assert.deepEqual(await round("2031-03-12T09:00:00Z"), [], "an hour late: not any more");
  await clear();
});

test("the evening before, far from the meeting's zone", async () => {
  const far = await user("Fay", "Pacific/Kiritimati");
  await run("INSERT INTO members VALUES(?,?,?)", wid, far.id, "editor");
  await planned({ remindMin: evening, members: [far.id, ben.id], timeZone: "Pacific/Pago_Pago" });
  assert.deepEqual(await round("2031-03-11T04:00:00Z"), ["Fay"], "18:00 on the 11th at UTC+14");
  assert.deepEqual(await round("2031-03-11T17:00:00Z"), ["Anna"]);
  assert.deepEqual(await round("2031-03-12T01:00:00Z"), ["Ben"]);
  await clear();
});

test("a trip to another zone does not remind twice", async () => {
  await planned({});
  assert.deepEqual(await round("2031-03-12T08:00:00Z"), ["Anna"]);
  await setDeviceZone(anna.id, "America/New_York");
  assert.deepEqual(await round("2031-03-12T13:00:00Z"), []);
  await setDeviceZone(anna.id, "Europe/Berlin");
  await clear();
});

test("a moved meeting reminds on its new day only, also when it was reminded before", async () => {
  const m = await planned({});
  await change(m, { start: "2031-03-14T00:00" });
  assert.deepEqual(await round("2031-03-12T08:00:00Z"), []);
  assert.deepEqual(await round("2031-03-14T08:00:00Z"), ["Anna"]);
  await change(m, { start: "2031-03-15T00:00" });
  assert.deepEqual(await round("2031-03-15T08:00:00Z"), ["Anna"]);
  await clear();
});

test("cancelled, a single day of a series left out, declined, disabled: no reminder", async () => {
  const m = await planned({});
  await meetings.cancelMeeting(anna, { meetingId: m }, NOW);
  assert.deepEqual(await round("2031-03-12T08:00:00Z"), []);
  // Daily for three days across the clock change, the second one left out.
  const rule = { freq: "daily", interval: 1, count: 3 };
  const s = await planned({ start: "2031-03-29T00:00", rule, members: [ben.id, cleo.id] });
  await meetings.cancelMeeting(anna, { meetingId: s, occurrence: at("2031-03-29T23:00:00Z") }, NOW);
  await run("UPDATE sched_attendees SET response='declined' WHERE meeting_id=? AND user_id=?", s, ben.id);
  await run("UPDATE users SET disabled=1 WHERE id=?", cleo.id);
  assert.deepEqual(await round("2031-03-29T08:00:00Z"), ["Anna"]);
  assert.deepEqual(await round("2031-03-30T07:00:00Z"), []);
  assert.deepEqual(await round("2031-03-31T06:59:00Z"), []);
  assert.deepEqual(await round("2031-03-31T07:00:00Z"), ["Anna"], "summer time");
  await run("UPDATE users SET disabled=0 WHERE id=?", cleo.id);
  await clear();
});

test("what is kept: a whole day only its own choices, a time never those; the text is no hurry", async () => {
  const kept = async (m: string) => (await one<{ remind_min: number }>("SELECT remind_min FROM sched_meetings WHERE id=?", m))?.remind_min;
  assert.equal(await kept(await planned({ remindMin: 10 })), 0, "an older app's ten minutes: none");
  assert.equal(await kept(await planned({ remindMin: undefined })), 0);
  assert.equal(await kept(await planned({ allDay: false, duration: 30, start: "2031-03-12T10:00", remindMin: morning })), 0);
  const m = await planned({ remindMin: evening });
  await change(m, { title: "Team day 2" });
  assert.equal(await kept(m), evening, "left out: it stays");
  await change(m, { allDay: false, start: "2031-03-12T10:00", duration: 45 });
  assert.equal(await kept(m), 0, "six hours before a time is not what was chosen");
  await assert.rejects(() => planned({ remindMin: -30 }));
  await clear();
  await planned({});
  await round("2031-03-12T08:00:00Z");
  const note = (await one<{ body: string; params: string; subtype: string }>("SELECT * FROM notifications WHERE user_id=? AND subtype='meeting_reminder'", anna.id))!;
  assert.equal(note.body, "Erinnerung: Team day");
  assert.equal(JSON.parse(note.params).allDay, "1");
  // Midnight itself reminds nobody: the reminder of a time is not used.
  await clear();
  await planned({ remindMin: evening });
  assert.deepEqual(await round("2031-03-11T23:00:00Z"), []);
});
