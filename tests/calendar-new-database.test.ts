// "Neue Datenbank anlegen" in "Kalender verbinden" (#1752,
// modules/calendar/calendar-database.ts): calendarSync.map makes the database with the
// sync, or neither. Against the local CalDAV mock.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Identity } from "../modules/shared/types";
import { CalDavMock } from "./caldav-server.test-utils";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calendar-new-"));
process.env.APP_URL = "https://flowplan.test";
process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE = "true";
const { id, run, one, all } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const sync = await import("../modules/calendar/calendar-sync");
sync.calendarSyncTesting({ sleep: async () => {} });

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  viewer = await user("viewer");
const wid = await createWorkspace(owner.id, "Neu");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const spaceId = (await bootstrap(owner, wid)).spaces.find((s) => s.visibility === "team")!.id;
const mock = new CalDavMock("anna", randomBytes(18).toString("base64url"));
await mock.start();
after(async () => await mock.stop());
const connect = async (who: Identity) => await sync.connectCalDav(who, { url: mock.origin, username: mock.username, password: mock.password });
const mapped = z.object({ id: z.string() });
const map = async (who: Identity, body: z.core.$loose["in"]) => mapped.parse(await command(who, { action: "calendarSync.map", ...body }));
const databases = async () => (await all<{ id: string }>("SELECT id FROM pages WHERE kind='database'")).length;
const soon = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10).replace(/-/g, "");

test("a new database for the calendar, and its events in it", async () => {
  const conn = await connect(owner);
  const calendarId = conn.calendars[0].id;
  mock.putEvent("work", "a.ics", ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Test//EN", "BEGIN:VEVENT", "UID:a", "DTSTAMP:20260101T000000Z", `DTSTART;VALUE=DATE:${soon(3)}`, `DTEND;VALUE=DATE:${soon(5)}`, "SUMMARY:Messe", "LOCATION:Halle 4", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n"));
  const { id: mapping } = await map(owner, { connectionId: conn.id, calendarId, calendarName: "Arbeit", newDatabase: { spaceId, title: "Arbeit" } });
  const row = (await one<{ page_id: string; view_id: string }>("SELECT page_id,view_id FROM calendar_sync_mappings WHERE id=?", mapping))!;
  const page = (await one<{ title: string; kind: string; space_id: string }>("SELECT title,kind,space_id FROM pages WHERE id=?", row.page_id))!;
  assert.deepEqual({ ...page }, { title: "Arbeit", kind: "database", space_id: spaceId });
  assert.equal(row.view_id, "calendar");
  await sync.syncCalendarMapping(mapping);
  const [event] = (await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=?", row.page_id)).map((r) => JSON.parse(r.cells));
  assert.equal(event.title, "Messe");
  assert.equal(event.location, "Halle 4");
  assert.ok(event.start < event.end);
});

test("a refused sync leaves no database, and the rights of the space count", async () => {
  const conn = await connect(owner);
  const before = await databases();
  // The calendar is already synced elsewhere, and nobody said to move it.
  await assert.rejects(map(owner, { connectionId: conn.id, calendarId: conn.calendars[0].id, newDatabase: { spaceId, title: "Zweite" } }), { status: 409 });
  await assert.rejects(map(owner, { connectionId: id(), calendarId: "x", newDatabase: { spaceId, title: "Fremd" } }), { status: 404 });
  await assert.rejects(map(owner, { connectionId: conn.id, calendarId: conn.calendars[0].id, newDatabase: { spaceId, title: " " } }));
  await assert.rejects(map(owner, { connectionId: conn.id, calendarId: conn.calendars[0].id }));
  const theirs = await connect(viewer);
  await assert.rejects(map(viewer, { connectionId: theirs.id, calendarId: theirs.calendars[0].id, newDatabase: { spaceId, title: "Nein" } }), { status: 403 });
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", spaceId);
  await assert.rejects(map(owner, { connectionId: conn.id, calendarId: conn.calendars[0].id, move: true, newDatabase: { spaceId, title: "Geheim" } }), { status: 409 });
  await run("UPDATE spaces SET encrypted=0 WHERE id=?", spaceId);
  assert.equal(await databases(), before);
});
