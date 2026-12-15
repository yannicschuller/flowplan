// Location and attendees in the CalDAV sync (#1035, modules/database-model/calendar-event-extras.ts,
// modules/calendar/calendar-sync.ts, modules/calendar/caldav-client.ts) against the local mock in
// tests/caldav-server.test-utils.ts: LOCATION both ways, ATTENDEE lines from e-mail
// and person properties with ORGANIZER from the account's
// calendar-user-address-set (RFC 6638), escaping and folding, answers
// (PARTSTAT) that leave the list alone, only Flowplan's own attendees
// removed, off unless chosen, invalid addresses skipped, no addresses in logs.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import type { Identity, View } from "../modules/shared/types";
import { CalDavMock } from "./caldav-server.test-utils";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-caldav-attendees-"));
process.env.APP_URL = "https://flowplan.test";
process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE = "true";
const { id, run, one } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const sync = await import("../modules/calendar/calendar-sync");
const client = await import("../modules/calendar/ical-event");
const { eventExtras } = await import("../modules/database-model/calendar-event-extras");
const text = await import("../modules/database-model/calendar-event-text");

sync.calendarSyncTesting({ sleep: async () => {} });

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@members.example`);
  return { id: uid, name, email: `${name}@members.example`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner");
const mia = await user("mia");
const wid = await createWorkspace(owner.id, "Einladungen"),
  boot = await bootstrap(owner, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, mia.id, "editor");
const act = async <Input extends { action: string }>(body: Input, who = owner): Promise<any> => await command(who, body);
const cells = async (rid: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells);
const version = async (rid: string) => (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rid))!.version;
const soon = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const unfold = (ics: string) => ics.replace(/\r\n[ \t]/g, "");
const vevent = (ics: string) => unfold(ics).split("\r\n");

async function invitationDatabase(title: string, eventText: View["eventText"]) {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title })).id;
  await act({
    action: "database.update",
    pageId,
    version: (await database(pageId)).version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      { id: "start", name: "Start", type: "date" },
      { id: "mail", name: "E-Mail", type: "email" },
      { id: "who", name: "Wer", type: "person", multiPerson: true },
      { id: "place", name: "Ort", type: "text" },
    ],
    views: [
      {
        id: "cal",
        name: "Kalender",
        type: "calendar",
        dateField: "start",
        calendar: { mode: "month", timeZone: "Europe/Berlin" },
        filters: [],
        sorts: [],
        ...(!!eventText && { eventText }),
      },
    ],
  });
  return pageId;
}

const username = `anna${randomBytes(3).toString("hex")}`;
const password = randomBytes(18).toString("base64url");
const mock = new CalDavMock(username, password);
mock.options.addresses = ["/principals/anna", "mailto:Anna@Cal.Example", "mailto:anna.alias@cal.example"];
await mock.start();
after(async () => await mock.stop());
const logged: string[] = [];
const capture = (t: import("node:test").TestContext) => t.mock.method(console, "error", (...args: unknown[]) => {
  logged.push(args.map(String).join(" "));
});
const connected = await sync.connectCalDav(owner, { url: mock.origin, username, password });
const fileOf = (eventId: string) => eventId.split("/").pop()!;
const eventOf = async (rowId: string) => {
  const item = (await one<{ event_id: string }>("SELECT event_id FROM calendar_sync_items WHERE row_id=?", rowId))!;
  return { file: fileOf(item.event_id), ...mock.event("work", fileOf(item.event_id))! };
};
const clearCalendar = () => {
  for (const file of mock.calendars.get("work")!.events.keys()) mock.deleteEvent("work", file);
};

test("iCalendar: LOCATION escaped, ATTENDEE and ORGANIZER with quoted CN, folded lines", () => {
  const organizer = { email: "anna@cal.example", name: 'Anna "Chefin" Muster', self: ["anna@cal.example"] };
  const fresh = client.newIcsEvent(
    {
      title: "Planung",
      description: "",
      allDay: false,
      start: "2026-10-06T08:00Z",
      end: "2026-10-06T09:00Z",
      location: "Raum 4, Haus B; 2. Stock \\ hinten",
      guests: [
        { email: "bo@example.org", name: "Bo; Berater, extern" },
        { email: "a-very-long-address-for-folding-the-line@subdomain.example.org", name: "Ein sehr langer Name, der die Zeile über 75 Bytes bringt – mit Umlauten äöü" },
      ],
      organizer,
    },
    { uid: "u1", link: "https://flowplan.test/#page=p", rowId: "r1" },
  );
  assert.ok(fresh.split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
  const lines = vevent(fresh);
  assert.ok(lines.includes("LOCATION:Raum 4\\, Haus B\\; 2. Stock \\\\ hinten"));
  assert.ok(lines.includes(`ORGANIZER;CN="Anna ^'Chefin^' Muster":mailto:anna@cal.example`));
  assert.ok(lines.includes(`ATTENDEE;CN="Bo; Berater, extern";CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:bo@example.org`));
  // Read back: the same location, names and organizer.
  const parsed = client.parseIcsEvent(fresh, "UTC")!;
  assert.equal(parsed.location, "Raum 4, Haus B; 2. Stock \\ hinten");
  assert.equal(parsed.organizer, "anna@cal.example");
  assert.deepEqual(parsed.attendees.map((a) => [a.email, a.name]), [
    ["bo@example.org", "Bo; Berater, extern"],
    ["a-very-long-address-for-folding-the-line@subdomain.example.org", "Ein sehr langer Name, der die Zeile über 75 Bytes bringt – mit Umlauten äöü"],
  ]);
  // Without an organizer: no ORGANIZER, no RSVP.
  const plain = vevent(client.newIcsEvent({ title: "x", description: "", allDay: true, start: "2026-10-06", end: "2026-10-06", guests: [{ email: "bo@example.org", name: "" }], organizer: null }, { link: "l", rowId: "r" }));
  assert.ok(!plain.some((l) => l.startsWith("ORGANIZER")));
  assert.ok(plain.includes("ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION:mailto:bo@example.org"));
  // Without location and attendees: exactly as before.
  const before = client.newIcsEvent({ title: "x", description: "", allDay: true, start: "2026-10-06", end: "2026-10-06" }, { uid: "u", link: "l", rowId: "r" });
  assert.ok(!/LOCATION|ATTENDEE|ORGANIZER/.test(before));
});

test("iCalendar: a change keeps answers and attendees added there, removes only Flowplan's, leaves other organizers' events alone", () => {
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VEVENT",
    "UID:m",
    "DTSTART:20261006T080000Z",
    "DTEND:20261006T090000Z",
    "SUMMARY:Alt",
    "LOCATION:Alt",
    "ORGANIZER:mailto:anna@cal.example",
    "ATTENDEE;PARTSTAT=ACCEPTED;CN=Bo:mailto:bo@example.org",
    "ATTENDEE;PARTSTAT=TENTATIVE:mailto:cy@example.org",
    "ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:dan@example.org",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
  const organizer = { email: "anna@cal.example", name: "Anna", self: ["anna@cal.example"] };
  const base = { title: "Neu", description: "", allDay: false, start: "2026-10-06T08:00Z", end: "2026-10-06T09:00Z" };
  // Flowplan has Bo and Eva; it sent Cy before (retired); Dan was added in the calendar.
  const lines = vevent(client.patchIcsEvent(ics, { ...base, location: "Neu, oben", guests: [{ email: "bo@example.org", name: "Bo" }, { email: "eva@example.org", name: "" }], organizer, retired: ["cy@example.org"] }));
  assert.ok(lines.includes("ATTENDEE;PARTSTAT=ACCEPTED;CN=Bo:mailto:bo@example.org"), "Bo's answer stays");
  assert.ok(!lines.some((l) => l.includes("cy@example.org")), "Cy removed in Flowplan");
  assert.ok(lines.includes("ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:dan@example.org"), "Dan added in the calendar stays");
  assert.ok(lines.includes("ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:eva@example.org"));
  assert.equal(lines.filter((l) => l.startsWith("ORGANIZER")).length, 1);
  assert.ok(lines.includes("LOCATION:Neu\\, oben") && !lines.includes("LOCATION:Alt"));
  // Undefined location and attendees: the event's own stay untouched.
  const untouched = vevent(client.patchIcsEvent(ics, base));
  assert.ok(untouched.includes("LOCATION:Alt") && untouched.includes("ATTENDEE;PARTSTAT=TENTATIVE:mailto:cy@example.org"));
  // Another account organizes it: its attendees are not Flowplan's to change.
  const foreign = vevent(client.patchIcsEvent(ics.replace("ORGANIZER:mailto:anna@cal.example", "ORGANIZER:mailto:boss@example.org"), { ...base, guests: [], organizer, retired: ["bo@example.org", "cy@example.org"] }));
  assert.equal(foreign.filter((l) => l.startsWith("ATTENDEE")).length, 3);
  assert.ok(foreign.includes("ORGANIZER:mailto:boss@example.org"));
  // Everyone Flowplan invited removed and nobody else left: no organizer either.
  const solo = ics.replace(/ATTENDEE;PARTSTAT=TENTATIVE[^\r]*\r\n/, "").replace(/ATTENDEE;PARTSTAT=NEEDS-ACTION[^\r]*\r\n/, "");
  const ended = vevent(client.patchIcsEvent(solo, { ...base, guests: [], organizer, retired: ["bo@example.org"] }));
  assert.ok(!ended.some((l) => l.startsWith("ATTENDEE") || l.startsWith("ORGANIZER")));
});

test("addresses: simple check, several per cell, invalid ones skipped", () => {
  assert.deepEqual(
    text.emailTokens("bo@example.org, Cy <cy@Example.org>; nope\n mailto:dan@example.org,x@y, a b@example.org").map(text.emailOf).filter(Boolean),
    ["bo@example.org", "cy@example.org", "dan@example.org"],
  );
  for (const bad of ["a@b", "a b@example.org", '"q"@example.org', "a@-x.example", "a..b@example.org", `${"x".repeat(65)}@example.org`, "a@example.org;x"])
    assert.equal(text.emailOf(bad), null, bad);
});

test("off by default: without chosen attendees no ATTENDEE or ORGANIZER goes out, a location alone only LOCATION", async (t) => {
  capture(t);
  clearCalendar();
  const plain = await invitationDatabase("Ohne Einladungen", undefined);
  const row = (await act({ action: "row.create", pageId: plain, cells: { title: "Treffen", start: soon(3), mail: "bo@example.org", who: [mia.id], place: "Raum 1" } })).id;
  const mapping = (await act({ action: "calendarSync.map", connectionId: connected.id, pageId: plain, viewId: "cal", calendarId: mock.calendarUrl("work") })).id;
  await sync.syncCalendarMapping(mapping);
  let ics = (await eventOf(row)).ics;
  assert.ok(!/ATTENDEE|ORGANIZER|LOCATION/.test(ics));
  // Only the location chosen.
  await act({ action: "calendarSync.unmap", id: mapping });
  clearCalendar();
  const located = await invitationDatabase("Nur Ort", { location: "place" });
  const other = (await act({ action: "row.create", pageId: located, cells: { title: "Treffen", start: soon(3), mail: "bo@example.org", place: "Raum 1" } })).id;
  const second = (await act({ action: "calendarSync.map", connectionId: connected.id, pageId: located, viewId: "cal", calendarId: mock.calendarUrl("work") })).id;
  await sync.syncCalendarMapping(second);
  ics = unfold((await eventOf(other)).ics);
  assert.match(ics, /\r\nLOCATION:Raum 1\r\n/);
  assert.ok(!/ATTENDEE|ORGANIZER/.test(ics));
  await act({ action: "calendarSync.unmap", id: second });
});

test("sync: attendees and organizer go out, answers leave the list, changes there come back, only Flowplan's attendees are removed", async (t) => {
  capture(t);
  clearCalendar();
  const pageId = await invitationDatabase("Einladungen", { location: "place", attendees: ["mail", "who"] });
  const row = (
    await act({
      action: "row.create",
      pageId,
      cells: { title: "Kick-off", start: `${soon(4)}T08:00Z`, mail: "bo@example.org, kein-gueltiger@, Cy <CY@example.org>, anna@cal.example", who: [mia.id, owner.id], place: "Raum 4, Haus B" },
    })
  ).id;
  const mapping = (await act({ action: "calendarSync.map", connectionId: connected.id, pageId, viewId: "cal", calendarId: mock.calendarUrl("work") })).id;
  let result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 1);
  let event = await eventOf(row);
  let lines = vevent(event.ics);
  // The account's address from calendar-user-address-set, never an attendee itself.
  assert.ok(lines.includes(`ORGANIZER;CN="owner":mailto:anna@cal.example`));
  const attendees = () => lines.filter((l) => l.startsWith("ATTENDEE")).map((l) => l.split(":mailto:")[1]);
  assert.deepEqual(attendees(), ["bo@example.org", "cy@example.org", "mia@members.example", "owner@members.example"]);
  assert.ok(lines.includes(`ATTENDEE;CN="mia";CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:mia@members.example`));
  assert.ok(lines.includes("LOCATION:Raum 4\\, Haus B"));

  // Quiet when nothing changed.
  mock.requests.length = 0;
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.pushed, result.updated], [0, 0]);
  assert.ok(!mock.requests.some((r) => r.method === "PUT"));

  // Answers in the calendar (and the server listing the organizer as an
  // attendee): the record and its addresses stay, nothing is written back.
  const before = await version(row);
  mock.putEvent(
    "work",
    event.file,
    unfold(event.ics)
      .replace("PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:bo@example.org", "PARTSTAT=ACCEPTED:mailto:bo@example.org")
      .replace("END:VEVENT", "ATTENDEE;ROLE=CHAIR;PARTSTAT=ACCEPTED:mailto:anna@cal.example\r\nEND:VEVENT"),
  );
  mock.requests.length = 0;
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.updated, result.pushed, result.conflicts], [0, 0, 0]);
  assert.equal(await version(row), before);
  assert.equal((await cells(row)).mail, "bo@example.org, kein-gueltiger@, Cy <CY@example.org>, anna@cal.example");
  assert.ok(!mock.requests.some((r) => r.method === "PUT"));

  // Location and a new attendee changed in the calendar: both come back.
  event = await eventOf(row);
  mock.putEvent("work", event.file, unfold(event.ics).replace(/LOCATION:[^\r]*/, "LOCATION:Online\\, Link folgt").replace("END:VEVENT", "ATTENDEE;CN=Dan:mailto:dan@example.org\r\nEND:VEVENT"));
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.updated, 1);
  assert.equal((await cells(row)).place, "Online, Link folgt");
  assert.equal((await cells(row)).mail, "bo@example.org, kein-gueltiger@, Cy <CY@example.org>, anna@cal.example, dan@example.org");
  assert.equal(result.pushed, 0);

  // Removed in Flowplan (Bo, Mia), location changed here: only those two go;
  // Bo's answer was the calendar's, the rest stays as it is.
  await act({ action: "row.update", pageId, rowId: row, version: await version(row), cells: { mail: "Cy <CY@example.org>, dan@example.org", who: [owner.id], place: "Raum 7" } });
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 1);
  event = await eventOf(row);
  lines = vevent(event.ics);
  assert.deepEqual(attendees().sort(), ["anna@cal.example", "cy@example.org", "dan@example.org", "owner@members.example"]);
  assert.ok(lines.includes("LOCATION:Raum 7"));

  // Added in the calendar while the record changed here and wins the
  // conflict: Flowplan never had that address, so it stays in the event.
  await act({ action: "row.update", pageId, rowId: row, version: await version(row), cells: { title: "Kick-off neu" } });
  mock.putEvent("work", event.file, unfold(event.ics).replace("END:VEVENT", "ATTENDEE:mailto:gast@example.org\r\nEND:VEVENT").replace(/LAST-MODIFIED:[^\r]*/, "LAST-MODIFIED:20000101T000000Z"));
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.conflicts, 1);
  lines = vevent((await eventOf(row)).ics);
  assert.ok(lines.some((l) => l.endsWith(":mailto:gast@example.org")));
  assert.ok(lines.some((l) => l.startsWith("SUMMARY:Kick-off neu")));

  // Nothing of the addresses reached the logs.
  assert.ok(!logged.some((line) => /@example\.org|@members\.example|@cal\.example/i.test(line)));
  await act({ action: "calendarSync.unmap", id: mapping });
});

test("people only with addresses the person may see: a guest of the workspace sees only their own", async () => {
  const guest = await user("gast");
  await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "editor");
  await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, guest.id);
  const pageId = await invitationDatabase("Gäste", { attendees: ["who", "mail"] });
  const page = (await one<any>("SELECT * FROM pages WHERE id=?", pageId))!;
  const { fields, views } = await database(pageId);
  const row = { cells: { who: [mia.id, guest.id], mail: "bo@example.org" } };
  const asMember = (await eventExtras(owner, page, fields, views[0], []))!;
  assert.deepEqual(asMember.guests(row).map((g) => g.email), ["mia@members.example", "gast@members.example", "bo@example.org"]);
  const asGuest = (await eventExtras({ ...guest, groups: [] }, page, fields, views[0], []))!;
  assert.deepEqual(asGuest.guests(row).map((g) => g.email), ["gast@members.example", "bo@example.org"]);
  // At most 100, each once.
  const many = { cells: { mail: Array.from({ length: 120 }, (_, i) => `p${i}@example.org`).join(", ") + ", P0@example.org" } };
  assert.equal(asMember.guests(many).length, 100);
});

test("without an address of the account: attendees without ORGANIZER and RSVP", async () => {
  clearCalendar();
  mock.options.addresses = undefined;
  const other = await user("ohne");
  const name = `ohne${randomBytes(3).toString("hex")}`;
  const secondMock = new CalDavMock(name, password);
  await secondMock.start();
  try {
    const conn = await sync.connectCalDav(other, { url: secondMock.origin, username: name, password });
    const space = (await bootstrap(owner, wid)).spaces[0].id;
    await run("INSERT INTO members VALUES(?,?,?)", wid, other.id, "editor");
    const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Ohne Organisator" }, other)).id;
    await act({
      action: "database.update",
      pageId,
      version: (await database(pageId)).version,
      fields: [
        { id: "title", name: "Title", type: "text" },
        { id: "start", name: "Start", type: "date" },
        { id: "mail", name: "E-Mail", type: "email" },
      ],
      views: [{ id: "cal", name: "Kalender", type: "calendar", dateField: "start", calendar: { mode: "month", timeZone: "UTC" }, filters: [], sorts: [], eventText: { attendees: ["mail"] } }],
    }, other);
    const row = (await act({ action: "row.create", pageId, cells: { title: "Ohne", start: soon(2), mail: "bo@example.org" } }, other)).id;
    const mapping = (await act({ action: "calendarSync.map", connectionId: conn.id, pageId, viewId: "cal", calendarId: secondMock.calendarUrl("work") }, other)).id;
    await sync.syncCalendarMapping(mapping);
    const item = (await one<{ event_id: string }>("SELECT event_id FROM calendar_sync_items WHERE row_id=?", row))!;
    const lines = vevent(secondMock.event("work", fileOf(item.event_id))!.ics);
    assert.ok(!lines.some((l) => l.startsWith("ORGANIZER")));
    assert.ok(lines.includes("ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION:mailto:bo@example.org"));
  } finally {
    await secondMock.stop();
  }
});

test("connections from before #1035: the account's addresses are asked for once and kept", async () => {
  clearCalendar();
  mock.options.addresses = ["mailto:anna@cal.example"];
  const { openSecret, sealSecret } = await import("../modules/platform/secret-box");
  const stored = (await one<{ refresh_token: string }>("SELECT refresh_token FROM calendar_connections WHERE id=?", connected.id))!;
  const aad = `calendar-sync-caldav:${connected.id}`;
  const { principal: _p, addresses: _a, addressesAt: _t, ...old } = JSON.parse(openSecret(stored.refresh_token, aad));
  await run("UPDATE calendar_connections SET refresh_token=? WHERE id=?", sealSecret(JSON.stringify(old), aad), connected.id);
  const pageId = await invitationDatabase("Alte Verbindung", { attendees: ["mail"] });
  const row = (await act({ action: "row.create", pageId, cells: { title: "Alt", start: soon(5), mail: "bo@example.org" } })).id;
  const mapping = (await act({ action: "calendarSync.map", connectionId: connected.id, pageId, viewId: "cal", calendarId: mock.calendarUrl("work") })).id;
  await sync.syncCalendarMapping(mapping);
  assert.ok(vevent((await eventOf(row)).ics).includes(`ORGANIZER;CN="owner":mailto:anna@cal.example`));
  const secret = JSON.parse(openSecret((await one<{ refresh_token: string }>("SELECT refresh_token FROM calendar_connections WHERE id=?", connected.id))!.refresh_token, aad));
  assert.deepEqual(secret.addresses, ["anna@cal.example"]);
  assert.equal(secret.password, password);
  // Kept: the next run does not ask again.
  mock.requests.length = 0;
  await sync.syncCalendarMapping(mapping);
  assert.ok(!mock.requests.some((r) => r.method === "PROPFIND" && r.path.startsWith("/dav/principals/")));
  await act({ action: "calendarSync.unmap", id: mapping });
});
