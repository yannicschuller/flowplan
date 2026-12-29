// Calendars by iCal link and My tasks in "Alle Kalender", the agenda and the
// sidebar's Calendar tab (#1924, lib/ical-calendars.ts, lib/ical-feed.ts,
// lib/calendar-tasks.ts): who sees what (a link of one's own, a journal's
// link, PIN, encrypted spaces, other members), the link that never leaves the
// server, refused addresses, links that are slow or broken, limits, series and
// time zones, and tasks that show once and can be ticked off.
// Runs on SQLite and, with DATABASE_URL, on PostgreSQL. No network but a
// server on 127.0.0.1.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-ical-calendars-"));
process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE = "true";
const { id, run, one, all } = await import("../lib/db");
const { bootstrap, command, database } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { allCalendars } = await import("../lib/all-calendars");
const { homeData, homeOptions } = await import("../lib/home-widgets");
const { ICAL_PER_PERSON, icalEvent, icalSubscriptions, testIcalCalendar } = await import("../lib/ical-calendars");
const { ageFeeds, forgetFeeds, keepFeed } = await import("../lib/ical-feed");
const { removeFromWorkspace } = await import("../lib/workspace-lifecycle");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const anna = await account("anna"),
  ben = await account("ben"),
  guest = await account("gast"),
  stranger = await account("fremd");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "viewer");
const sid = (await bootstrap(anna, wid)).spaces[0].id;
const act = async (who: Identity, body: Record<string, unknown>): Promise<any> => await command(who, body);

// ---- A calendar server on this computer ----

const ics = (name: string, ...events: string[][]) => ["BEGIN:VCALENDAR", "VERSION:2.0", `X-WR-CALNAME:${name}`, ...events.flatMap((e) => ["BEGIN:VEVENT", ...e, "END:VEVENT"]), "END:VCALENDAR", ""].join("\r\n");
const WORK = ics(
  "Proton\\, work",
  ["UID:dentist", "SUMMARY:Dentist", "DTSTART:20310312T080000Z", "DTEND:20310312T090000Z", "LOCATION:Main Street 1", "DESCRIPTION:Bring the card\\nand be early"],
  ["UID:trip", "SUMMARY:Trip", "DTSTART;VALUE=DATE:20310305", "DTEND;VALUE=DATE:20310308"],
  ["UID:gone", "SUMMARY:Cancelled", "STATUS:CANCELLED", "DTSTART:20310313T080000Z", "DTEND:20310313T090000Z"],
  // Every Tuesday, 19:00 in Berlin, over the change of the clocks.
  ["UID:choir", "SUMMARY:Choir", "DTSTART;TZID=Europe/Berlin:20200107T190000", "DTEND;TZID=Europe/Berlin:20200107T203000", "RRULE:FREQ=WEEKLY", "EXDATE;TZID=Europe/Berlin:20310318T190000"],
  ["UID:late", "SUMMARY:Late flight", "DTSTART:20310320T233000Z", "DTEND:20310321T003000Z"],
  ["UID:old", "SUMMARY:Long ago", "DTSTART:20210312T080000Z", "DTEND:20210312T090000Z"],
);
let asked = 0;
let answer: (path: string) => { status?: number; body?: string; location?: string; hang?: boolean } = () => ({ body: WORK });
const server = createServer((req, res) => {
  asked++;
  const a = answer(req.url || "/");
  if (a.hang) return;
  if (a.location) return void res.writeHead(302, { location: a.location }).end();
  res.writeHead(a.status ?? 200, { "content-type": "text/calendar" }).end(a.body ?? "");
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
after(() => {
  server.closeAllConnections();
  server.close();
});
const BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const MARCH = { workspaceId: wid, from: "2031-02-24", to: "2031-04-06", zone: "Europe/Berlin" };
const refused = (status: number, text?: RegExp) => (e: { status?: number; message?: string }) => {
  assert.equal(e.status, status, String(e.message));
  if (text) assert.match(String(e.message), text);
  return true;
};
const add = (who: Identity, path: string, more: Record<string, unknown> = {}) => act(who, { action: "icalCalendar.add", workspaceId: wid, url: `${BASE}${path}`, ...more }) as Promise<{ id: string; name: string; events: number }>;
const names = (a: { external: { title: string }[] }) => a.external.map((e) => e.title);

const work = await add(anna, "/work.ics?key=SECRETKEY", { color: "#0CA678" });

test("a link of one's own: its name, its events, series, time zones, whole days, nothing cancelled", async () => {
  assert.deepEqual([work.name, work.events], ["Proton, work", 6]);
  const march = await allCalendars(anna, MARCH);
  const calendar = march.calendars.find((c) => c.id === work.id);
  assert.deepEqual(calendar, { id: work.id, name: "Proton, work", color: "#0ca678", kind: "ical" });
  assert.deepEqual(names(march), ["Choir", "Choir", "Trip", "Choir", "Dentist", "Late flight", "Choir", "Choir"]);
  // 25 February, 4, 11, (not 18), 25 March and 1 April: 18:00 UTC in winter, 17:00 in summer.
  assert.deepEqual(march.external.filter((e) => e.title === "Choir").map((e) => e.start), ["2031-02-25T18:00:00.000Z", "2031-03-04T18:00:00.000Z", "2031-03-11T18:00:00.000Z", "2031-03-25T18:00:00.000Z", "2031-04-01T17:00:00.000Z"]);
  assert.deepEqual(march.external.filter((e) => e.title === "Trip").map((e) => [e.start, e.end, e.timed]), [["2031-03-05", "2031-03-07", false]]);
  // Only the days asked for; 23:30 UTC is the next day in Berlin.
  assert.deepEqual(names(await allCalendars(anna, { ...MARCH, from: "2031-03-20", to: "2031-03-20" })), []);
  assert.deepEqual(names(await allCalendars(anna, { ...MARCH, from: "2031-03-21", to: "2031-03-21" })), ["Late flight"]);
  assert.deepEqual(names(await allCalendars(anna, { ...MARCH, from: "2031-03-20", to: "2031-03-20", zone: "UTC" })), ["Late flight"]);
  assert.deepEqual(names(await allCalendars(anna, { ...MARCH, from: "2031-03-07", to: "2031-03-07" })), ["Trip"]);
  // Hidden: still in the list, its events are not.
  const hidden = await allCalendars(anna, { ...MARCH, hidden: [work.id, "tasks"] });
  assert.ok(hidden.calendars.some((c) => c.id === work.id));
  assert.deepEqual([hidden.external, hidden.tasks], [[], []]);
});

test("one event with its place and description, only for whom the calendar is there", async () => {
  const dentist = (await allCalendars(anna, MARCH)).external.find((e) => e.title === "Dentist")!;
  const asks = { workspaceId: wid, calendar: work.id, key: dentist.key, day: "2031-03-12", zone: "Europe/Berlin" };
  assert.deepEqual(await icalEvent(anna, asks), {
    title: "Dentist",
    start: "2031-03-12T08:00:00.000Z",
    end: "2031-03-12T09:00:00.000Z",
    timed: true,
    calendar: "Proton, work",
    color: "#0ca678",
    location: "Main Street 1",
    description: "Bring the card\nand be early",
  });
  await assert.rejects(icalEvent(ben, asks), refused(404));
  await assert.rejects(icalEvent(anna, { ...asks, key: "nothing" }), refused(404));
  await assert.rejects(icalEvent(stranger, asks), (e: { status?: number }) => e.status === 403 || e.status === 404);
});

test("personal: other members see nothing of it and cannot change it; the link stays on the server", async () => {
  for (const who of [ben, guest]) {
    const theirs = await allCalendars(who, MARCH);
    assert.ok(!theirs.calendars.some((c) => c.kind === "ical"));
    assert.deepEqual(theirs.external, []);
    assert.deepEqual(await icalSubscriptions(who), []);
    await assert.rejects(act(who, { action: "icalCalendar.update", id: work.id, name: "Mine now" }), refused(404));
    await assert.rejects(act(who, { action: "icalCalendar.remove", id: work.id }), refused(404));
  }
  await assert.rejects(add(stranger, "/work.ics"), (e: { status?: number }) => e.status === 403 || e.status === 404);
  await assert.rejects(act({ ...anna, apiScope: "write" }, { action: "icalCalendar.add", workspaceId: wid, url: `${BASE}/x.ics` }), refused(403));
  await assert.rejects(act({ ...anna, demo: true } as Identity, { action: "icalCalendar.add", workspaceId: wid, url: `${BASE}/x.ics` }), refused(403));
  const list = await icalSubscriptions(anna);
  assert.deepEqual([list.length, list[0].host, list[0].state, list[0].workspace], [1, "127.0.0.1", "ok", "Team"]);
  assert.ok(!JSON.stringify([list, await allCalendars(anna, MARCH), work]).includes("SECRETKEY"));
  const row = (await one<Record<string, unknown>>("SELECT * FROM ical_subscriptions WHERE id=?", work.id))!;
  assert.ok(!JSON.stringify(row).includes("SECRETKEY"));
  assert.ok(!JSON.stringify(await all("SELECT * FROM audit")).includes("SECRETKEY"));
});

test("a guest who may only read has calendars of their own", async () => {
  const own = await add(guest, "/guest.ics", { name: "Mine" });
  assert.ok((await allCalendars(guest, MARCH)).calendars.some((c) => c.id === own.id && c.name === "Mine"));
  await act(guest, { action: "icalCalendar.update", id: own.id, name: "Renamed", color: "#123456" });
  assert.deepEqual((await icalSubscriptions(guest)).map((s) => [s.name, s.color]), [["Renamed", "#123456"]]);
  await act(guest, { action: "icalCalendar.update", id: own.id, color: null });
  assert.deepEqual((await icalSubscriptions(guest)).map((s) => [s.name, s.color]), [["Renamed", null]]);
  await act(guest, { action: "icalCalendar.remove", id: own.id });
  assert.deepEqual(await icalSubscriptions(guest), []);
});

test("the same link twice, wrong addresses and what is no calendar are refused", async () => {
  await assert.rejects(add(anna, "/work.ics?key=SECRETKEY"), refused(409));
  for (const url of ["", "ftp://example.com/a.ics", "file:///etc/passwd", "https://user:pass@example.com/a.ics", "not an address"])
    await assert.rejects(act(anna, { action: "icalCalendar.add", workspaceId: wid, url }), refused(400));
  answer = () => ({ body: "<html>Sign in</html>" });
  await assert.rejects(add(anna, "/page.html?token=SECRETKEY"), (e: { status?: number; message?: string }) => refused(400, /keinen Kalender/)(e) && !String(e.message).includes("SECRETKEY"));
  answer = () => ({ status: 404 });
  await assert.rejects(add(anna, "/none.ics"), refused(400, /gibt es keinen Kalender/));
  answer = () => ({ body: `BEGIN:VCALENDAR\r\n${"X".repeat(3_100_000)}` });
  await assert.rejects(add(anna, "/large.ics"), refused(400, /zu groß/));
  answer = () => ({ body: WORK });
});

test("addresses of the own network only where the instance allows them, redirects included", async () => {
  process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE = "false";
  try {
    const before = asked;
    for (const url of ["https://127.0.0.1/a.ics", "https://10.0.0.1/a.ics", "webcal://169.254.169.254/latest", "https://[::1]/a.ics", "https://localhost/a.ics"]) await assert.rejects(testIcalCalendar(anna, { url }), refused(400));
    await assert.rejects(add(anna, "/plain-http.ics"), refused(400));
    assert.equal(asked, before);
  } finally {
    process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE = "true";
  }
  // Not to another kind of address either.
  answer = () => ({ location: "file:///etc/passwd" });
  await assert.rejects(add(anna, "/away.ics"), refused(400));
  answer = () => ({ body: WORK });
});

test("a broken or slow link does not hold up the others, keeps its last events and says so", async () => {
  const second = await add(anna, "/second.ics", { name: "Second" });
  // Read before: the server is not asked again for ten minutes.
  const before = asked;
  await allCalendars(anna, MARCH);
  assert.equal(asked, before);
  // After a restart, one link hangs: the other's events are there, the slow one is still loading.
  forgetFeeds();
  answer = (path) => (path.startsWith("/second") ? { hang: true } : { body: WORK });
  const started = Date.now();
  const slow = await allCalendars(anna, MARCH);
  assert.ok(Date.now() - started < 3000, "does not wait for the slow server");
  assert.deepEqual(slow.calendars.filter((c) => c.kind === "ical").map((c) => c.state), [undefined, "pending"]);
  assert.ok(names(slow).includes("Dentist"));
  assert.deepEqual([...new Set(slow.external.map((e) => e.calendar))], [work.id]);
  // It answers with an error: said at that calendar only.
  forgetFeeds();
  answer = (path) => (path.startsWith("/second") ? { status: 500 } : { body: WORK });
  const broken = await allCalendars(anna, MARCH);
  assert.deepEqual(broken.calendars.filter((c) => c.kind === "ical").map((c) => c.state), [undefined, "failed"]);
  assert.ok(names(broken).includes("Dentist"));
  // And is not asked again with every look at the calendar.
  const tries = asked;
  await allCalendars(anna, MARCH);
  assert.equal(asked, tries);
  // A link that worked keeps its events when it fails later; after an hour it says so.
  answer = () => ({ status: 503 });
  ageFeeds(11 * 60_000);
  assert.ok(names(await allCalendars(anna, MARCH)).includes("Dentist"));
  await new Promise((done) => setTimeout(done, 200));
  assert.equal((await allCalendars(anna, MARCH)).calendars.find((c) => c.id === work.id)!.state, undefined);
  ageFeeds(60 * 60_000);
  await allCalendars(anna, MARCH);
  await new Promise((done) => setTimeout(done, 200));
  const old = await allCalendars(anna, MARCH);
  assert.equal(old.calendars.find((c) => c.id === work.id)!.state, "failed");
  assert.ok(names(old).includes("Dentist"));
  assert.equal((await icalSubscriptions(anna))[0].state, "failed");
  // Back again: new events arrive in the background.
  answer = () => ({ body: ics("Work", ["UID:new", "SUMMARY:New one", "DTSTART:20310312T080000Z"]) });
  ageFeeds(8 * 60 * 60_000);
  await allCalendars(anna, MARCH);
  await new Promise((done) => setTimeout(done, 200));
  const back = await allCalendars(anna, MARCH);
  assert.ok(names(back).includes("New one") && !names(back).includes("Dentist"));
  assert.ok(back.calendars.every((c) => !c.state));
  await act(anna, { action: "icalCalendar.remove", id: second.id });
  answer = () => ({ body: WORK });
  forgetFeeds();
});

test("a rule without end and a calendar with very many events stay within their limits", async () => {
  const endless = await add(ben, "/endless.ics");
  answer = () => ({ body: ics("Endless", ...Array.from({ length: 60 }, (_, i) => [`UID:d${i}`, `SUMMARY:Daily ${i}`, "DTSTART:19700101T080000Z", "RRULE:FREQ=DAILY"]), ...Array.from({ length: 5000 }, (_, i) => [`UID:s${i}`, `SUMMARY:Single ${i}`, "DTSTART:20310312T080000Z"])) });
  forgetFeeds();
  const started = Date.now();
  await allCalendars(ben, MARCH);
  let many = await allCalendars(ben, MARCH);
  for (let i = 0; many.calendars.some((c) => c.state === "pending") && i < 10; i++) many = await allCalendars(ben, MARCH);
  assert.ok(Date.now() - started < 15_000);
  // How many fit into the reading time depends on the machine; what is cut says so.
  assert.ok(many.external.length > 0 && many.external.length <= 1500, String(many.external.length));
  assert.equal(many.capped, true);
  await act(ben, { action: "icalCalendar.remove", id: endless.id });
  answer = () => ({ body: WORK });
  forgetFeeds();
});

test("at most twenty links per person", async () => {
  const dora = await account("dora");
  await run("INSERT INTO members VALUES(?,?,?)", wid, dora.id, "editor");
  for (let i = 0; i < ICAL_PER_PERSON; i++) await add(dora, `/many-${i}.ics`);
  await assert.rejects(add(dora, "/one-more.ics"), refused(400, /20/));
  // Leaving the workspace takes them along.
  await removeFromWorkspace(dora.id, wid);
  assert.equal((await all("SELECT id FROM ical_subscriptions WHERE user_id=?", dora.id)).length, 0);
});

test("a journal's link: for its editors, never its readers, not behind its PIN, not encrypted, not when left out, never twice", async () => {
  const url = "https://calendar.example.test/private-SECRETKEY.ics";
  keepFeed({ url, allowPrivate: false }, ics("J", ["UID:a", "SUMMARY:Team lunch", "CLASS:PRIVATE", "LOCATION:Secret place", "DTSTART:20310312T110000Z", "DTEND:20310312T120000Z"]));
  const journal = (await act(anna, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "journal", title: "Diary" })).id as string;
  await act(anna, { action: "journal.settings", pageId: journal, icsUrl: url });
  const seen = async (who: Identity) => (await allCalendars(who, MARCH)).calendars.filter((c) => c.kind === "ical" && c.id !== work.id).map((c) => c.name);
  for (const who of [anna, ben]) assert.deepEqual(await seen(who), ["Diary (iCal)"]);
  assert.deepEqual(await seen(guest), []);
  const march = await allCalendars(ben, MARCH);
  await assert.rejects(icalEvent(guest, { workspaceId: wid, calendar: journal, key: march.external[0].key, day: "2031-03-12", zone: "UTC" }), refused(404));
  assert.deepEqual(names(march), ["Team lunch"]);
  assert.ok(!JSON.stringify(march).includes("SECRETKEY"));
  // Marked as private there: only the title.
  const event = await icalEvent(ben, { workspaceId: wid, calendar: journal, key: march.external[0].key, day: "2031-03-12", zone: "UTC" });
  assert.deepEqual([event.title, event.location], ["Team lunch", ""]);
  // The person subscribed to the same link: once, as their own.
  keepFeed({ url, allowPrivate: true }, ics("Own", ["UID:a", "SUMMARY:Team lunch", "DTSTART:20310312T110000Z"]));
  const own = (await act(ben, { action: "icalCalendar.add", workspaceId: wid, url })) as { id: string };
  assert.deepEqual((await allCalendars(ben, MARCH)).calendars.filter((c) => c.kind === "ical").map((c) => [c.id, c.name]), [[own.id, "Own"]]);
  await act(ben, { action: "icalCalendar.remove", id: own.id });
  // Two journals with one link: once.
  const other = (await act(anna, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "journal", title: "Other" })).id as string;
  await act(anna, { action: "journal.settings", pageId: other, icsUrl: url });
  assert.equal((await seen(ben)).length, 1);
  await act(anna, { action: "journal.settings", pageId: other, icsUrl: "" });
  // Left out of the journal's days, or its days show no events.
  await act(anna, { action: "journal.settings", pageId: journal, options: { eventsOff: ["ics"] } });
  assert.deepEqual(await seen(ben), []);
  await act(anna, { action: "journal.settings", pageId: journal, options: { eventsOff: [], events: false } });
  assert.deepEqual(await seen(ben), []);
  await act(anna, { action: "journal.settings", pageId: journal, options: { events: true } });
  assert.equal((await seen(ben)).length, 1);
  // Behind its PIN.
  await act(anna, { action: "journal.lock", pageId: journal, pin: "471108" });
  assert.deepEqual(await seen(ben), []);
  await assert.rejects(icalEvent(ben, { workspaceId: wid, calendar: journal, key: march.external[0].key, day: "2031-03-12", zone: "UTC" }), refused(404));
  await act(anna, { action: "journal.lock", pageId: journal, pin: null, current: "471108" });
  // In a private space, and in an encrypted one.
  const space = (await act(anna, { action: "space.create", workspaceId: wid, name: "Private", private: true })).id as string;
  await run("UPDATE pages SET space_id=? WHERE id=?", space, journal);
  assert.deepEqual([await seen(ben), await seen(anna)], [[], ["Diary (iCal)"]]);
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", space);
  assert.deepEqual(await seen(anna), []);
  await run("DELETE FROM journal_settings WHERE page_id=?", journal);
});

test("calendar switched off for the workspace: no iCal calendars, none added", async () => {
  await act(anna, { action: "workspace.modules", workspaceId: wid, turnOff: ["calendar"] });
  assert.ok(!(await allCalendars(anna, MARCH)).calendars.some((c) => c.kind === "ical"));
  await assert.rejects(add(anna, "/off.ics"), refused(403));
  await act(anna, { action: "workspace.modules", workspaceId: wid, turnOn: ["calendar"] });
});

// ---- My tasks ----

const FIELDS: Field[] = [
  { id: "title", name: "Title", type: "text" },
  { id: "when", name: "Due", type: "date" },
  { id: "who", name: "Who", type: "person" },
  { id: "done", name: "Done", type: "checkbox" },
];
const item = (text: string, due: string, more = "") => `<li data-type="taskItem" data-checked="false" data-due="${due}"${more}><p>${text}</p></li>`;
const { htmlState } = await import("../lib/document-server");
async function notes(who: Identity, title: string, ...tasks: string[]) {
  const pageId = (await act(who, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "document", title })).id as string;
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
  await act(who, { action: "document.sync", workspaceId: wid, pageId, generation, update: Buffer.from(htmlState(`<ul data-type="taskList">${tasks.join("")}</ul>`)).toString("base64") });
}
await notes(anna, "Notes", item("Send the report", "2031-03-12"), item("Water the plants", "2031-03-14", ' data-repeat="weekly/1/d=5"'));
await notes(ben, "Ben's notes", item("For Ben", "2031-03-15"), item("Given to Anna", "2031-05-15", ` data-assignees='${JSON.stringify([{ id: anna.id, name: "Anna" }])}'`));
const db = (await act(anna, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title: "Tasks" })).id as string;
await act(anna, { action: "database.update", pageId: db, version: (await database(db)).version, fields: FIELDS, views: [{ id: "cal", name: "Calendar", type: "calendar", filters: [], sorts: [], dateField: "when" }] });
await act(anna, { action: "row.create", pageId: db, cells: { title: "A record", when: "2031-03-12", who: [anna.id] } });

test("My tasks: the dated open tasks from documents, records once through their calendar", async () => {
  const march = await allCalendars(anna, MARCH);
  assert.deepEqual(march.tasks.map((t) => [t.text, t.day, t.page, t.canEdit]), [["Send the report", "2031-03-12", "Notes", true], ["Water the plants", "2031-03-14", "Notes", true]]);
  assert.deepEqual(march.events.map((e) => e.title), ["A record"]);
  assert.deepEqual((await allCalendars(anna, { ...MARCH, from: "2031-03-13", to: "2031-03-14" })).tasks.map((t) => t.text), ["Water the plants"]);
  // The same as My tasks lists for each person.
  const { myTaskLists } = await import("../lib/task-badges");
  for (const who of [anna, ben, guest]) assert.deepEqual((await allCalendars(who, MARCH)).tasks.map((t) => t.text), (await myTaskLists(who, wid, "dated", "2031-03-12")).tasks.filter((t) => t.due! <= MARCH.to).map((t) => t.text));
  assert.deepEqual((await allCalendars(anna, { ...MARCH, from: "2031-05-15", to: "2031-05-15" })).tasks.map((t) => t.text), ["Given to Anna"]);
});

test("ticking one off with My tasks' command; a repeating one moves on, undo brings it back", async () => {
  const tasks = async () => (await allCalendars(anna, MARCH)).tasks;
  const [report, plants] = await tasks();
  const where = (t: typeof report) => ({ pageId: t.pageId, rowId: t.rowId, index: t.index, text: t.text });
  await act(anna, { action: "task.update", ...where(report), checked: true });
  assert.deepEqual((await tasks()).map((t) => t.text), ["Water the plants"]);
  await act(anna, { action: "tasks.batch.undo", undo: [{ kind: "task.update", ...where(report), status: "open" }] });
  assert.deepEqual((await tasks()).map((t) => t.text), ["Send the report", "Water the plants"]);
  assert.equal(plants.repeat, "weekly/1/d=5");
  await act(anna, { action: "task.update", ...where(plants), checked: true, today: "2031-03-14" });
  assert.deepEqual((await tasks()).filter((t) => t.text === "Water the plants").map((t) => t.day), ["2031-03-21"]);
  await act(anna, { action: "tasks.batch.undo", undo: [{ kind: "task.delete", ...where(plants), index: plants.index + 1 }, { kind: "task.update", ...where(plants), status: "open", repeat: plants.repeat }] });
  assert.deepEqual((await tasks()).map((t) => [t.text, t.day, t.repeat]), [["Send the report", "2031-03-12", undefined], ["Water the plants", "2031-03-14", "weekly/1/d=5"]]);
});

// ---- The start page's agenda and the sidebar's tab ----

type Item = { type: string; title: string; day: string; calendar: string; color?: string; external?: { calendar: string }; tick?: { index: number; canEdit: boolean }; tickRecord?: boolean };
async function agenda(who: Identity, config: Record<string, unknown>, today = "2031-03-10") {
  const [widget] = (await homeData(who, { workspaceId: wid, today, zone: "Europe/Berlin", widgets: [{ id: "a", kind: "calendar", config }] })).widgets;
  assert.ok(widget.ok, JSON.stringify(widget));
  return widget.data as { items: Item[]; total: number; calendars: number; stale?: string[]; pending?: boolean; counts?: Record<string, number> };
}
const WEEK = ["Choir", "A record", "Dentist", "Send the report", "Water the plants"];

test("the agenda: list and month with iCal events and tasks, a choice of calendars stays a choice", async () => {
  const week = await agenda(anna, { range: "week" });
  assert.deepEqual(week.items.map((i) => i.title), WEEK);
  assert.equal(week.total, WEEK.length);
  const dentist = week.items.find((i) => i.title === "Dentist")!;
  assert.deepEqual([dentist.calendar, dentist.color, dentist.external?.calendar], ["Proton, work", "#0ca678", work.id]);
  assert.deepEqual(week.items.find((i) => i.title === "Send the report")!.tick, { index: 0, text: "Send the report", canEdit: true });
  // Nothing of Anna's for Ben.
  assert.deepEqual((await agenda(ben, { range: "week" })).items.map((i) => i.title), ["A record", "For Ben"]);
  // Chosen: only the database, or only the link.
  assert.deepEqual((await agenda(anna, { range: "week", tasks: false, sources: [{ pageId: db, viewId: "cal" }] })).items.map((i) => i.title), ["A record"]);
  assert.deepEqual((await agenda(anna, { range: "week", tasks: false, sources: [{ pageId: work.id }] })).items.map((i) => i.title), ["Choir", "Dentist"]);
  // Somebody else's link in a shared layout: nothing.
  assert.deepEqual((await agenda(ben, { range: "week", tasks: false, sources: [{ pageId: work.id }] })).items, []);
  // The sidebar: tasks from documents only, a record the calendar does not hold stays out.
  await run("UPDATE databases SET views=? WHERE page_id=?", JSON.stringify([{ id: "cal", name: "Table", type: "table", filters: [], sorts: [] }]), db);
  assert.ok((await agenda(anna, { range: "week" })).items.some((i) => i.title === "A record" && i.type === "task" && i.tickRecord));
  assert.ok(!(await agenda(anna, { range: "week", tasks: "documents", max: 40 })).items.some((i) => i.title === "A record"));
  const month = await agenda(anna, { display: "month", month: "2031-03" });
  assert.deepEqual([month.counts!["2031-03-05"], month.counts!["2031-03-11"], month.counts!["2031-03-14"]], [1, 1, 1]);
  assert.ok(month.items.some((i) => i.title === "Trip" && i.external));
  // The settings offer the link by name.
  const options = (await homeOptions(anna, { workspaceId: wid, kind: "calendar" })) as { calendars: { pageId: string; database: string; kind?: string }[] };
  assert.deepEqual(options.calendars.filter((c) => c.kind === "ical").map((c) => [c.pageId, c.database]), [[work.id, "Proton, work"]]);
});

test("the agenda names a calendar that does not answer", async () => {
  answer = () => ({ status: 500 });
  forgetFeeds();
  const week = await agenda(anna, { range: "week" });
  assert.deepEqual(week.stale, ["Proton, work"]);
  assert.ok(week.items.some((i) => i.title === "Send the report"));
  answer = () => ({ body: WORK });
  forgetFeeds();
});
