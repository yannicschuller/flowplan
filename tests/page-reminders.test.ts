// "Erinnern …" of pages and records (#810, modules/notifications/page-reminders.ts): due at
// the chosen minute in the person's zone, delivered once (also after
// downtime), private, gone with the page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bootstrap, Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-page-reminders-"));
const { run, id, one, all } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { processPageReminders, setPageReminder, pageReminderRound } = await import("../modules/notifications/page-reminders");
const { notificationLine } = await import("../modules/notifications/notification-display");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const anna = await person("Anna"),
  ben = await person("Ben"),
  rita = await person("Rita");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, rita.id, "viewer");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const newPage = async (title: string, kind = "document") =>
  createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title, kind })).id;
const pageId = await newPage("Quartalsbericht");
const listReminders = async (filter: { workspaceId?: string; pageId?: string; rowId?: string | null }) => {
  const result = await command(anna, { action: "pageReminder.list", ...filter });
  return z.object({ reminders: z.array(z.object({ id: z.string(), at: z.string() })) }).parse(result).reminders;
};
const inbox = async (user: Identity) =>
  await all<Bootstrap["notifications"][number]>(
    "SELECT id,body,page_id,row_id,thread_id,read_at,created_at,kind,subtype,params FROM notifications WHERE user_id=? AND kind='page_reminder' ORDER BY seq",
    user.id,
  );
// 2027-03-28 is the day Europe/Berlin moves to summer time (02:00 → 03:00).
const set = async (user: Identity, at: string, extra: { id?: string; note?: string; timeZone?: string } = {}, now = Date.parse("2027-03-01T00:00:00Z")) =>
  (await setPageReminder(user, { pageId, at, timeZone: "Europe/Berlin", ...extra }, now)).reminder;

test("a reminder is due at its minute in the person's zone and goes out once", async () => {
  const reminder = await set(rita, "2027-03-28T09:00:30+02:00", { note: "Zahlen prüfen" });
  // 09:00 summer time in Berlin is 07:00 UTC; the seconds are dropped.
  assert.equal(reminder.at, "2027-03-28T07:00:00.000Z");
  assert.equal(reminder.timeZone, "Europe/Berlin");
  assert.equal(reminder.title, "Quartalsbericht");
  assert.equal(await processPageReminders(Date.parse("2027-03-28T06:59:59Z")), 0);
  assert.equal(await processPageReminders(Date.parse("2027-03-28T07:00:00Z")), 1);
  assert.equal(await processPageReminders(Date.parse("2027-03-28T07:01:00Z")), 0);
  const [note] = await inbox(rita);
  assert.equal(note.page_id, pageId);
  assert.equal(note.subtype, "page_reminder");
  assert.match(note.body, /Erinnerung: „Quartalsbericht“ – Zahlen prüfen/);
  const line = notificationLine(note, (_de, en) => en);
  assert.equal(line.title, "Reminder: Quartalsbericht");
  assert.equal(line.detail, "Zahlen prüfen");
  assert.equal(line.category, "task");
  // Delivered reminders are gone from the list.
  assert.deepEqual((await command(rita, { action: "pageReminder.list" })), { reminders: [] });
});

test("reminders missed while the server was down go out at the next round", async () => {
  await set(anna, "2027-03-29T08:00:00+02:00");
  await set(anna, "2027-03-30T08:00:00+02:00");
  await set(anna, "2027-04-02T08:00:00+02:00");
  assert.equal(await pageReminderRound(() => {}, Date.parse("2027-03-31T12:00:00Z")), true);
  assert.equal((await inbox(anna)).length, 2);
  const left = await listReminders({ workspaceId: wid });
  assert.deepEqual(left.map((r) => r.at), ["2027-04-02T06:00:00.000Z"]);
});

test("reminders are private: only their person lists, changes or deletes them", async () => {
  const mine = await set(ben, "2027-05-01T10:00:00+02:00");
  assert.deepEqual((await listReminders({ pageId })).map((r) => r.id).includes(mine.id), false);
  await assert.rejects(command(anna, { action: "pageReminder.delete", id: mine.id }), /Erinnerung nicht gefunden/);
  await assert.rejects(setPageReminder(anna, { id: mine.id, pageId, at: "2027-05-02T10:00:00+02:00" }, Date.parse("2027-03-01T00:00:00Z")), /Erinnerung nicht gefunden/);
  // Changed by its person: the same reminder at another time.
  const moved = await set(ben, "2027-05-02T10:15:00+02:00", { id: mine.id });
  assert.equal(moved.id, mine.id);
  assert.equal(moved.at, "2027-05-02T08:15:00.000Z");
  // Nothing about it in the activity log.
  assert.equal((await all("SELECT 1 FROM audit WHERE action LIKE 'pageReminder.%'")).length, 0);
  await command(ben, { action: "pageReminder.delete", id: mine.id });
  assert.equal(await one("SELECT 1 FROM page_reminders WHERE id=?", mine.id), undefined);
});

test("a time in the past, a broken zone or a stranger are refused", async () => {
  await assert.rejects(set(anna, "2027-02-01T10:00:00+01:00"), /Vergangenheit/);
  await assert.rejects(set(anna, "2027-05-01T10:00:00+02:00", { timeZone: "Mars/Olympus" }), /Zeitzone/);
  const stranger = await person("Fremd");
  await assert.rejects(set(stranger, "2027-05-01T10:00:00+02:00"));
});

test("without access, or with the page in the trash, a reminder lapses unseen; archived pages still remind", async () => {
  const before = (await inbox(ben)).length;
  const other = await newPage("Archivseite");
  const archived = (await setPageReminder(ben, { pageId: other, at: "2027-06-01T09:00:00Z" }, Date.parse("2027-03-01T00:00:00Z"))).reminder;
  await command(anna, { action: "page.archive", pageId: other });
  const trashed = await newPage("Weg damit");
  await setPageReminder(ben, { pageId: trashed, at: "2027-06-01T09:00:00Z" }, Date.parse("2027-03-01T00:00:00Z"));
  await command(anna, { action: "page.delete", pageId: trashed });
  // Ben's archived page, and Anna's reminder of 2 April left from above.
  assert.equal(await processPageReminders(Date.parse("2027-06-01T09:00:00Z")), 2);
  const notes = await inbox(ben);
  assert.equal(notes.length, before + 1);
  assert.equal(notes.at(-1)!.page_id, archived.pageId);
  assert.equal((await all("SELECT 1 FROM page_reminders WHERE user_id=?", ben.id)).length, 0);
  // Rita, who can read the page now, cannot once she is no member any more.
  await set(rita, "2027-06-02T09:00:00Z");
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, rita.id);
  const ritaBefore = (await inbox(rita)).length;
  assert.equal(await processPageReminders(Date.parse("2027-06-02T09:00:00Z")), 0);
  assert.equal((await inbox(rita)).length, ritaBefore);
  await run("INSERT INTO members VALUES(?,?,?)", wid, rita.id, "viewer");
});

test("reminders go with the page when it is deleted for good, and remind of records too", async () => {
  const doomed = await newPage("Endgültig");
  await setPageReminder(anna, { pageId: doomed, at: "2027-06-01T09:00:00Z" }, Date.parse("2027-03-01T00:00:00Z"));
  await command(anna, { action: "page.delete", pageId: doomed });
  await command(anna, { action: "page.purge", pageId: doomed });
  assert.equal((await all("SELECT 1 FROM page_reminders WHERE page_id=?", doomed)).length, 0);
  // A record: its title, and the record in the notification.
  const db = await newPage("Kunden", "database");
  const rowId = createdResult(await command(anna, { action: "row.create", pageId: db, cells: {} })).id;
  const fields: { id: string }[] = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", db))!.fields);
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ [fields[0].id]: "ACME GmbH" }), rowId);
  const reminder = (await setPageReminder(anna, { pageId: db, rowId, at: "2027-07-01T09:00:00Z" }, Date.parse("2027-03-01T00:00:00Z"))).reminder;
  assert.equal(reminder.title, "ACME GmbH");
  assert.equal(await processPageReminders(Date.parse("2027-07-01T09:00:00Z")), 1);
  const last = (await inbox(anna)).at(-1)!;
  assert.equal(last.row_id, rowId);
  assert.match(last.body, /ACME GmbH/);
});

test("the list of one page tells the page's own reminders (rowId null) from a record's", async () => {
  const db = await newPage("Projekte", "database");
  const rowId = createdResult(await command(anna, { action: "row.create", pageId: db, cells: {} })).id;
  const now = Date.parse("2027-03-01T00:00:00Z");
  const own = (await setPageReminder(anna, { pageId: db, at: "2027-08-01T09:00:00Z" }, now)).reminder;
  const record = (await setPageReminder(anna, { pageId: db, rowId, at: "2027-08-02T09:00:00Z" }, now)).reminder;
  const list = async (extra: { rowId?: string | null }) =>
    (await listReminders({ pageId: db, ...extra })).map((r) => r.id);
  assert.deepEqual(await list({}), [own.id, record.id]);
  assert.deepEqual(await list({ rowId: null }), [own.id]);
  assert.deepEqual(await list({ rowId }), [record.id]);
});
