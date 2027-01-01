import { nowText } from "../lib/db-driver/dialect";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calendar-sync-"));
process.env.APP_URL = "https://flowplan.test";
process.env.GOOGLE_CALENDAR_CLIENT_ID = "google-client";
process.env.GOOGLE_CALENDAR_CLIENT_SECRET = "google-secret";
process.env.MS_CALENDAR_CLIENT_ID = "ms-client";
process.env.MS_CALENDAR_CLIENT_SECRET = "ms-secret";
const { id, run, one, all } = await import("../lib/db");
const { command, database, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { hash } = await import("../lib/auth");
const { rollJournal } = await import("../lib/journal");
const { myTasks } = await import("../lib/doc-tasks");
const { parseIcs, icsEventsOn } = await import("../lib/journal-extras");
const { withMeetingNotes } = await import("../lib/meeting-notes");
const { sealSecret } = await import("../lib/secret-box");
const sync = await import("../lib/calendar-sync");
type CalendarRequest = import("../lib/calendar-sync").CalendarRequest;

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  viewer = await user("viewer");
const wid = await createWorkspace(owner.id, "Sync"),
  boot = await bootstrap(owner, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const act = async (body: Record<string, unknown>, who = owner): Promise<any> => await command(who, body);
async function calendarDatabase(title: string) {
  const pageId = (await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title })).id as string;
  await act({
    action: "database.update",
    pageId,
    version: (await database(pageId)).version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      { id: "start", name: "Start", type: "date" },
      { id: "end", name: "End", type: "date" },
      { id: "people", name: "People", type: "person" },
    ],
    views: [{ id: "cal", name: "Kalender", type: "calendar", dateField: "start", endDateField: "end", calendar: { mode: "month", timeZone: "Europe/Berlin" }, filters: [], sorts: [] }],
  });
  return pageId;
}
const version = async (rid: string) => (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rid))!.version;
const cells = async (rid: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells);
const soon = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/* ---------- A fake network ---------- */

type Handler = (r: CalendarRequest) => { status: number; body?: unknown } | undefined;
const requests: CalendarRequest[] = [];
let handlers: Handler[] = [];
let hold = async (_r: CalendarRequest) => {};
const waits: number[] = [];
sync.calendarSyncTesting({
  transport: async (r) => {
    requests.push(r);
    await hold(r);
    for (const h of handlers) {
      const answer = h(r);
      if (answer) return { status: answer.status, body: answer.body === undefined ? "" : JSON.stringify(answer.body) };
    }
    return { status: 599, body: "" };
  },
  sleep: async (ms) => {
    waits.push(ms);
  },
});
const idToken = (claims: Record<string, unknown>) =>
  ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "sig"].join(".");
let tokenCount = 0;
// The token endpoints of both providers.
function tokenEndpoint(nonce: () => string): Handler {
  return (r) => {
    if (!/oauth2\.googleapis\.com\/token|login\.microsoftonline\.com\/.+\/token/.test(r.url)) return;
    const form = new URLSearchParams(r.body);
    const google = r.url.includes("google");
    if (form.get("grant_type") === "refresh_token") return { status: 200, body: { access_token: `access-${++tokenCount}`, expires_in: 3600 } };
    assert.equal(form.get("code"), "the-code");
    assert.ok(form.get("code_verifier"));
    return {
      status: 200,
      body: {
        access_token: `access-${++tokenCount}`,
        refresh_token: "refresh-secret-value",
        expires_in: 3600,
        id_token: idToken({
          iss: google ? "https://accounts.google.com" : "https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0",
          aud: google ? "google-client" : "ms-client",
          nonce: nonce(),
          exp: Math.floor(Date.now() / 1000) + 600,
          email: google ? "owner@gmail.test" : undefined,
          preferred_username: google ? undefined : "owner@contoso.test",
        }),
      },
    };
  };
}
async function connect(provider: "google" | "microsoft", who = owner) {
  const { url, flow } = await sync.startCalendarConnection(who, provider);
  const stored = (await one<{ nonce: string; state: string }>("SELECT nonce,state FROM calendar_oauth_flows WHERE id=?", hash(flow)))!;
  handlers = [tokenEndpoint(() => stored.nonce)];
  const params = new URLSearchParams({ code: "the-code", state: new URL(url).searchParams.get("state")! });
  return sync.finishCalendarConnection(who, provider, flow, params);
}

test("connecting: PKCE, state and nonce are checked; the refresh token is sealed", async () => {
  const { url, flow } = await sync.startCalendarConnection(owner, "google");
  const target = new URL(url);
  assert.equal(target.origin + target.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(target.searchParams.get("code_challenge_method"), "S256");
  assert.equal(target.searchParams.get("redirect_uri"), "https://flowplan.test/api/calendar-sync/callback/google");
  assert.equal(target.searchParams.get("access_type"), "offline");
  // A wrong state ends the flow.
  await assert.rejects(sync.finishCalendarConnection(owner, "google", flow, new URLSearchParams({ code: "the-code", state: "forged" })), /Ungültige Antwort/);
  await assert.rejects(sync.finishCalendarConnection(owner, "google", flow, new URLSearchParams({ code: "the-code", state: target.searchParams.get("state")! })), /abgelaufen/);
  // Someone else's flow does not count for this person.
  const other = await sync.startCalendarConnection(owner, "google");
  await assert.rejects(sync.finishCalendarConnection(viewer, "google", other.flow, new URLSearchParams({ state: "x" })), /abgelaufen/);
  // A token whose nonce does not match is refused.
  const third = await sync.startCalendarConnection(owner, "google");
  handlers = [tokenEndpoint(() => "other-nonce")];
  await assert.rejects(
    sync.finishCalendarConnection(owner, "google", third.flow, new URLSearchParams({ code: "the-code", state: new URL(third.url).searchParams.get("state")! })),
    /Ungültige Antwort/,
  );
  const cid = await connect("google");
  const stored = (await one<{ refresh_token: string; account: string }>("SELECT refresh_token,account FROM calendar_connections WHERE id=?", cid))!;
  assert.equal(stored.account, "owner@gmail.test");
  assert.ok(!stored.refresh_token.includes("refresh-secret-value"));
  // Connecting the same account again keeps one connection.
  assert.equal(await connect("google"), cid);
  assert.equal((await all("SELECT 1 FROM calendar_connections WHERE user_id=?", owner.id)).length, 1);
  // Demo accounts and API tokens cannot connect.
  await assert.rejects(async () => await sync.startCalendarConnection({ ...owner, apiScope: "write" }, "google"), /nur im Browser/);
});

/* ---------- Google ---------- */

type GoogleEvent = Record<string, any>;
function fakeGoogle() {
  const events = new Map<string, GoogleEvent>();
  const changed = new Set<string>();
  let n = 0;
  const state = { events, changed, gone: false, limited: 0 };
  const touch = (e: GoogleEvent) => {
    e.updated = new Date(Date.now() + n * 1000).toISOString();
    events.set(e.id, e);
    changed.add(e.id);
  };
  const handler: Handler = (r) => {
    const base = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
    if (r.url.startsWith("https://www.googleapis.com/calendar/v3/users/me/calendarList"))
      return { status: 200, body: { items: [{ id: "primary", summary: "Owner", primary: true }, { id: "team@group", summary: "Team" }] } };
    if (!r.url.startsWith(base)) return;
    assert.match(r.headers.authorization, /^Bearer access-/);
    if (state.limited > 0) {
      state.limited--;
      return { status: 429, body: { error: { message: "rate" } } };
    }
    const url = new URL(r.url);
    const eventId = decodeURIComponent(url.pathname.split("/events")[1]?.slice(1) || "");
    if (r.method === "GET") {
      const token = url.searchParams.get("syncToken");
      if (token && state.gone) {
        state.gone = false;
        return { status: 410, body: {} };
      }
      assert.equal(url.searchParams.get("singleEvents"), "true");
      const items = token ? [...changed].map((k) => events.get(k)!) : [...events.values()];
      changed.clear();
      return { status: 200, body: { items, nextSyncToken: `sync-${++n}` } };
    }
    if (r.method === "POST") {
      const body = JSON.parse(r.body!);
      const e = { ...body, id: `g${++n}`, status: "confirmed" };
      touch(e);
      return { status: 200, body: e };
    }
    if (r.method === "PATCH") {
      const e = events.get(eventId);
      if (!e || e.status === "cancelled") return { status: 404, body: {} };
      const body = JSON.parse(r.body!);
      const merged = { ...e, ...body, start: { ...e.start, ...body.start }, end: { ...e.end, ...body.end } };
      for (const k of ["start", "end"]) for (const [key, value] of Object.entries(merged[k])) if (value === null) delete merged[k][key];
      touch(merged);
      return { status: 200, body: merged };
    }
    if (r.method === "DELETE") {
      const e = events.get(eventId);
      if (e) touch({ ...e, status: "cancelled" });
      return { status: 204 };
    }
  };
  return { ...state, state, handler, touch };
}

test("Google: records go out, events come in, changes and deletions both ways", async () => {
  const pageId = await calendarDatabase("Termine Google");
  const cid = (await one<{ id: string }>("SELECT id FROM calendar_connections WHERE user_id=? AND provider='google'", owner.id))!.id;
  const google = fakeGoogle();
  handlers = [tokenEndpoint(() => ""), google.handler];
  const calendars = await sync.listExternalCalendars(owner, cid);
  assert.deepEqual(calendars.map((c) => c.name), ["Owner", "Team"]);
  // Only editors of the database map it.
  await assert.rejects(async () => await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: "primary" }, viewer), /Kalenderverbindung nicht gefunden|Keine Berechtigung/);
  const day = soon(3);
  const planning = (await act({ action: "row.create", pageId, cells: { title: "Planung", start: `${day}T08:00Z`, end: `${day}T09:30Z` } })).id;
  const mapping = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: "primary", calendarName: "Owner" })).id;
  // An event that already is in the calendar.
  google.touch({ id: "ext1", status: "confirmed", summary: "Urlaub", description: "Strand\n\nSonne", start: { date: soon(10) }, end: { date: soon(13) } });

  let result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.created, 1);
  assert.equal(result.pushed, 1);
  const holiday = (await one<{ row_id: string }>("SELECT row_id FROM calendar_sync_items WHERE event_id='ext1'"))!.row_id;
  assert.deepEqual([(await cells(holiday)).title, (await cells(holiday)).start, (await cells(holiday)).end], ["Urlaub", soon(10), soon(12)]);
  assert.match((await one<{ content: string }>("SELECT content FROM rows WHERE id=?", holiday))!.content, /<p>Strand<\/p><p><\/p><p>Sonne<\/p>/);
  const pushed = [...google.events.values()].find((e) => e.summary === "Planung")!;
  assert.equal(pushed.start.dateTime, `${day}T08:00:00Z`);
  assert.equal(pushed.start.timeZone, "Europe/Berlin");
  assert.equal(pushed.extendedProperties.private.flowplanRow, planning);
  assert.ok(pushed.description.endsWith(`— Flowplan: https://flowplan.test/#page=${pageId}&row=${planning}`));

  // Our own changes coming back change nothing; a second run is quiet.
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.created, result.updated, result.pushed, result.conflicts], [0, 0, 0, 0]);

  // A booking Flowplan entered there itself (#1666) is a meeting, not a record.
  await run("INSERT INTO appt_events(id,connection_id,calendar_id,event_id,created_at) VALUES(?,?,'primary','booked',0)", id(), cid);
  google.touch({ id: "booked", status: "confirmed", summary: "Visit: Eve", start: { dateTime: `${day}T16:00:00Z` }, end: { dateTime: `${day}T17:00:00Z` } });
  assert.equal((await sync.syncCalendarMapping(mapping)).created, 0);

  // Moved in the calendar (other time zone): the record follows.
  google.touch({ ...pushed, summary: "Planung neu", start: { dateTime: `${day}T14:00:00+02:00` }, end: { dateTime: `${day}T15:00:00+02:00` } });
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.updated, 1);
  assert.deepEqual([(await cells(planning)).title, (await cells(planning)).start, (await cells(planning)).end], ["Planung neu", `${day}T12:00Z`, `${day}T13:00Z`]);

  // Changed here: the event follows, all-day with an exclusive end.
  await act({ action: "row.update", pageId, rowId: planning, version: await version(planning), cells: { start: day, end: soon(4) } });
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 1);
  const allDay = google.events.get(pushed.id)!;
  assert.deepEqual([allDay.start.date, allDay.end.date, allDay.start.dateTime], [day, soon(5), undefined]);

  // Both sides changed: the later change wins, with an audit line.
  await act({ action: "row.update", pageId, rowId: planning, version: await version(planning), cells: { title: "Hier geändert" } });
  await run("UPDATE rows SET updated_at=? WHERE id=?", nowText(Date.now() - 3_600_000), planning);
  google.touch({ ...google.events.get(pushed.id)!, summary: "Dort geändert" });
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.conflicts, 1);
  assert.equal((await cells(planning)).title, "Dort geändert");
  const line = (await one<{ detail: string }>("SELECT detail FROM audit WHERE action='calendar.sync.conflict' AND resource_id=?", planning))!;
  assert.equal(JSON.parse(line.detail).winner, "remote");

  // Deleted in the calendar: the record goes to the trash.
  google.touch({ ...google.events.get("ext1")!, status: "cancelled" });
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.deleted, 1);
  assert.equal(await one("SELECT 1 FROM rows WHERE id=?", holiday), undefined);
  assert.ok(await one("SELECT 1 FROM row_trash WHERE id=?", holiday));

  // Deleted here: the event goes.
  await act({ action: "row.delete", pageId, rowId: planning });
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.removed, 1);
  assert.equal(google.events.get(pushed.id)!.status, "cancelled");
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM calendar_sync_items WHERE mapping_id=?", mapping))!.n, 0);
});

test("Google: a document with angle brackets or tag-like text survives its own echo", async () => {
  const { replaceRowDocument } = await import("../lib/row-documents");
  const pageId = await calendarDatabase("Termine Klammern");
  const cid = (await one<{ id: string }>("SELECT id FROM calendar_connections WHERE user_id=? AND provider='google'", owner.id))!.id;
  await run("DELETE FROM calendar_sync_mappings WHERE connection_id=?", cid);
  const google = fakeGoogle();
  handlers = [tokenEndpoint(() => ""), google.handler];
  const day = soon(3);
  const docs = [
    "<h2>Agenda</h2><ul><li>Parser: <strong>Vec&lt;u8&gt;</strong> statt String</li><li>Kontakt: Anna &lt;anna@example.org&gt;</li></ul>",
    "<p>Fett mit &lt;b&gt;Text&lt;/b&gt; und &lt;br&gt; schreiben</p>",
  ];
  const rids: string[] = [];
  for (const doc of docs) {
    const rid = (await act({ action: "row.create", pageId, cells: { title: "Review", start: `${day}T08:00Z`, end: `${day}T09:00Z` } })).id;
    await replaceRowDocument(rid, doc, owner.id);
    rids.push(rid);
  }
  const html = async (rid: string) => (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", rid))!.html;
  const before = await Promise.all(rids.map(html));
  const mapping = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: "primary" })).id;
  let result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 2);
  for (let i = 0; i < 2; i++) {
    result = await sync.syncCalendarMapping(mapping);
    assert.deepEqual([result.updated, result.pushed, result.conflicts], [0, 0, 0]);
  }
  assert.deepEqual(await Promise.all(rids.map(html)), before);
  await run("DELETE FROM calendar_sync_mappings WHERE id=?", mapping);
});

test("Google: free and out-of-office events keep how they count, for finding a time and the status", async () => {
  const { busyOfPeople } = await import("../lib/scheduling/freebusy");
  const pageId = await calendarDatabase("Termine Abwesenheit");
  const cid = (await one<{ id: string }>("SELECT id FROM calendar_connections WHERE user_id=? AND provider='google'", owner.id))!.id;
  await run("DELETE FROM calendar_sync_mappings WHERE connection_id=?", cid);
  const google = fakeGoogle();
  handlers = [tokenEndpoint(() => ""), google.handler];
  const day = soon(3);
  google.touch({ id: "busy1", status: "confirmed", summary: "Review", start: { dateTime: `${day}T08:00:00Z` }, end: { dateTime: `${day}T09:00:00Z` } });
  google.touch({ id: "free1", status: "confirmed", summary: "Lunch?", transparency: "transparent", start: { dateTime: `${day}T11:00:00Z` }, end: { dateTime: `${day}T12:00:00Z` } });
  google.touch({ id: "oof1", status: "confirmed", summary: "Urlaub", eventType: "outOfOffice", start: { date: soon(5) }, end: { date: soon(7) } });
  const mapping = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: "primary" })).id;
  await sync.syncCalendarMapping(mapping);
  const shows = Object.fromEntries(
    (await all<{ event_id: string; free_busy: string | null }>("SELECT event_id,free_busy FROM calendar_sync_items WHERE mapping_id=?", mapping)).map((r) => [r.event_id, r.free_busy]),
  );
  assert.deepEqual(shows, { busy1: null, free1: "free", oof1: "oof" });
  const from = Date.parse(`${day}T00:00:00Z`);
  const found = (await busyOfPeople([owner.id], wid, from, from + 6 * 86_400_000)).get(owner.id)!;
  // The free event is not busy; the absence covers its whole days in the view's zone (Berlin).
  const { Temporal } = await import("@js-temporal/polyfill");
  const berlin = (date: string) => Temporal.PlainDate.from(date).toZonedDateTime({ timeZone: "Europe/Berlin" }).epochMilliseconds;
  assert.deepEqual(found.busy, [[Date.parse(`${day}T08:00:00Z`), Date.parse(`${day}T09:00:00Z`)], [berlin(soon(5)), berlin(soon(7))]]);
  assert.deepEqual(found.out, [[berlin(soon(5)), berlin(soon(7))]]);
  // Marked busy again in the calendar: counts as busy.
  google.touch({ ...google.events.get("free1")!, transparency: "opaque" });
  await sync.syncCalendarMapping(mapping);
  assert.equal((await one<{ free_busy: string | null }>("SELECT free_busy FROM calendar_sync_items WHERE event_id='free1'"))!.free_busy, null);
  await run("DELETE FROM calendar_sync_mappings WHERE id=?", mapping);
});

test("a description changed in the calendar never replaces the record's document (#979)", async () => {
  const { replaceRowDocument } = await import("../lib/row-documents");
  const pageId = await calendarDatabase("Termine Einweg");
  const cid = (await one<{ id: string }>("SELECT id FROM calendar_connections WHERE user_id=? AND provider='google'", owner.id))!.id;
  await run("DELETE FROM calendar_sync_mappings WHERE connection_id=?", cid);
  const google = fakeGoogle();
  handlers = [tokenEndpoint(() => ""), google.handler];
  const day = soon(4);
  const rid = (await act({ action: "row.create", pageId, cells: { title: "Workshop", start: `${day}T08:00Z`, end: `${day}T09:00Z` } })).id;
  const doc = '<h2>Ablauf</h2><p>Mit <strong>fett</strong> und <em>kursiv</em></p><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Raum buchen</p></li></ul>';
  await replaceRowDocument(rid, doc, owner.id);
  const html = async () => (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", rid))!.html;
  const before = await html();
  const mapping = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: "primary" })).id;
  let result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 1);
  const eventOf = () => [...google.events.values()].find((e) => e.extendedProperties.private.flowplanRow === rid)!;
  const sent = eventOf().description;
  const quiet = async () => {
    for (let i = 0; i < 2; i++) {
      const again = await sync.syncCalendarMapping(mapping);
      assert.deepEqual([again.updated, again.pushed, again.conflicts], [0, 0, 0]);
    }
  };

  // Only the description changed in the calendar: the document stays, the
  // record is not touched, and the next push puts the record's text back.
  const rowVersion = await version(rid);
  google.touch({ ...eventOf(), description: "Nur noch Text" });
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.updated, result.conflicts, result.pushed], [0, 0, 1]);
  assert.equal(await html(), before);
  assert.equal(await version(rid), rowVersion);
  assert.equal(eventOf().description, sent);
  await quiet();

  // Title, dates and description changed there: title and dates follow, the document stays.
  google.touch({ ...eventOf(), summary: "Workshop neu", start: { dateTime: `${day}T10:00:00Z` }, end: { dateTime: `${day}T11:00:00Z` }, description: "<p>Ganz anders</p>" });
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.updated, result.conflicts, result.pushed], [1, 0, 1]);
  assert.deepEqual([(await cells(rid)).title, (await cells(rid)).start, (await cells(rid)).end], ["Workshop neu", `${day}T10:00Z`, `${day}T11:00Z`]);
  assert.equal(await html(), before);
  assert.equal(eventOf().description, sent);
  assert.equal(eventOf().summary, "Workshop neu");
  await quiet();

  // Changed here meanwhile (the document) and only the description there: no conflict, Flowplan's text goes out.
  await replaceRowDocument(rid, "<p>Neuer <strong>Plan</strong></p>", owner.id);
  google.touch({ ...eventOf(), description: "Kalendertext" });
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.updated, result.conflicts, result.pushed], [0, 0, 1]);
  assert.equal(await html(), "<p>Neuer <strong>Plan</strong></p>");
  assert.match(eventOf().description, /^Neuer Plan/);
  await quiet();
  assert.equal(await one("SELECT 1 FROM audit WHERE action='calendar.sync.conflict' AND resource_id=?", rid), undefined);

  // A new event from the calendar still brings its description as the start of the document.
  google.touch({ id: "fresh", status: "confirmed", summary: "Neu dort", description: "Erste Zeile\n\nZweite", start: { date: soon(6) }, end: { date: soon(7) } });
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.created, 1);
  const fresh = (await one<{ row_id: string }>("SELECT row_id FROM calendar_sync_items WHERE event_id='fresh'"))!.row_id;
  assert.match((await one<{ content: string }>("SELECT content FROM rows WHERE id=?", fresh))!.content, /<p>Erste Zeile<\/p><p><\/p><p>Zweite<\/p>/);
  await run("DELETE FROM calendar_sync_mappings WHERE id=?", mapping);
});

test("Google: rate limits back off, an expired sync token starts over, errors back off the mapping", async () => {
  const pageId = await calendarDatabase("Termine Retry");
  const cid = (await one<{ id: string }>("SELECT id FROM calendar_connections WHERE user_id=? AND provider='google'", owner.id))!.id;
  await run("DELETE FROM calendar_sync_mappings WHERE connection_id=?", cid);
  const google = fakeGoogle();
  handlers = [tokenEndpoint(() => ""), google.handler];
  const mapping = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: "primary" })).id;
  google.touch({ id: "r1", status: "confirmed", summary: "Eins", start: { dateTime: `${soon(2)}T10:00:00Z` }, end: { dateTime: `${soon(2)}T11:00:00Z` } });
  google.state.limited = 2;
  waits.length = 0;
  let result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.created, 1);
  assert.deepEqual(waits, [1000, 2000]);
  google.state.gone = true;
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pulled, 1, "full listing after 410");
  assert.equal(result.created, 0, "known events are not created twice");
  // The provider fails: the run ends, the mapping waits longer.
  handlers = [tokenEndpoint(() => ""), () => ({ status: 400, body: {} })];
  await assert.rejects(sync.syncCalendarMapping(mapping), /Kalenderanbieter meldet einen Fehler/);
  const stored = (await one<{ failures: number; next_at: number; last_error: string }>("SELECT failures,next_at,last_error FROM calendar_sync_mappings WHERE id=?", mapping))!;
  assert.equal(stored.failures, 1);
  assert.ok(stored.next_at > Date.now() + 15 * 60_000);
  assert.match(stored.last_error, /Kalenderanbieter/);
  await run("DELETE FROM calendar_sync_mappings WHERE id=?", mapping);
});

test("the sync worker pauses while the instance is read-only for a move", async () => {
  const pageId = await calendarDatabase("Termine Umzug");
  const cid = (await one<{ id: string }>("SELECT id FROM calendar_connections WHERE user_id=? AND provider='google'", owner.id))!.id;
  await run("DELETE FROM calendar_sync_mappings WHERE connection_id=?", cid);
  const google = fakeGoogle();
  handlers = [tokenEndpoint(() => ""), google.handler];
  const mapping = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: "primary" })).id;
  await run("UPDATE calendar_sync_mappings SET next_at=0,last_sync_at=NULL WHERE id=?", mapping);
  const { MOVE_KEY } = await import("../lib/instance-read-only");
  await run("INSERT INTO instance_settings(key,value) VALUES(?,?)", MOVE_KEY, JSON.stringify({ readOnlyAt: Date.now() }));
  try {
    requests.length = 0;
    await sync.syncDueCalendars();
    assert.equal(requests.length, 0, "no call to the provider, no token refresh");
    assert.equal((await one<{ last_sync_at: number | null }>("SELECT last_sync_at FROM calendar_sync_mappings WHERE id=?", mapping))!.last_sync_at, null);
  } finally {
    await run("DELETE FROM instance_settings WHERE key=?", MOVE_KEY);
  }
  await sync.syncDueCalendars();
  assert.ok(requests.length > 0);
  assert.ok((await one<{ last_sync_at: number | null }>("SELECT last_sync_at FROM calendar_sync_mappings WHERE id=?", mapping))!.last_sync_at);
  await run("DELETE FROM calendar_sync_mappings WHERE id=?", mapping);
});

test("the round takes every due calendar, several accounts at once, the calendars of one account one after another", async () => {
  await run("UPDATE calendar_sync_mappings SET next_at=?", Date.now() + 3_600_000);
  const pages = [await calendarDatabase("Round A"), await calendarDatabase("Round B")];
  const google = fakeGoogle();
  // Every refresh token is good for one use, as at Microsoft.
  const valid = new Map<string, string>();
  const people: string[] = [];
  for (let i = 0; i < 51; i++) {
    const who = await user(`cal${i}`);
    people.push(who.id);
    await run("INSERT INTO members VALUES(?,?,?)", wid, who.id, "editor");
    await connect("google", who);
    const conn = (await one<{ id: string }>("SELECT id FROM calendar_connections WHERE user_id=?", who.id))!.id;
    const token = `refresh:${i}:0`;
    valid.set(String(i), token);
    await run("UPDATE calendar_connections SET refresh_token=?,access_token=NULL,access_expires=0 WHERE id=?", sealSecret(token, `calendar-sync:${conn}`), conn);
    for (const [n, pageId] of pages.entries())
      await run(
        "INSERT INTO calendar_sync_mappings(id,connection_id,user_id,page_id,view_id,calendar_id,next_at,created_at) VALUES(?,?,?,?,'cal',?,0,0)",
        id(), conn, who.id, pageId, n ? "second" : "primary",
      );
  }
  const refreshing = new Set<string>();
  let most = 0;
  handlers = [
    (r) => {
      const [, account, n] = /refresh(?::|%3A)(\d+)(?::|%3A)(\d+)/.exec(r.body || "") || [];
      if (!account) return;
      if (valid.get(account) !== `refresh:${account}:${n}`) return { status: 400, body: { error: "invalid_grant" } };
      const next = `refresh:${account}:${Number(n) + 1}`;
      valid.set(account, next);
      return { status: 200, body: { access_token: `access-${++tokenCount}`, expires_in: 60, refresh_token: next } };
    },
    google.handler,
    () => ({ status: 200, body: { items: [], nextSyncToken: "t" } }),
  ];
  hold = async (r) => {
    const account = /refresh(?::|%3A)(\d+)/.exec(r.body || "")?.[1];
    if (!account) return;
    refreshing.add(account);
    most = Math.max(most, refreshing.size);
    // The first ones wait for each other: how many come together.
    for (let i = 0; i < 100 && most < 5; i++) await new Promise((done) => setTimeout(done, 5));
    refreshing.delete(account);
  };
  try {
    await sync.syncDueCalendars();
  } finally {
    hold = async () => {};
  }
  const rows = await all<{ next_at: number; last_error: string | null }>(`SELECT next_at,last_error FROM calendar_sync_mappings WHERE user_id IN (${people.map(() => "?").join(",")})`, ...people);
  assert.equal(rows.length, 102);
  assert.deepEqual(rows.filter((r) => r.last_error).map((r) => r.last_error), [], "no account lost its sign-in to a run beside it");
  assert.ok(rows.every((r) => Number(r.next_at) > Date.now()), "none is left for the next minute");
  assert.equal(most, 5);
  for (const uid of people) await run("DELETE FROM users WHERE id=?", uid);
});

test("records the person may only read are not synced", async () => {
  const pageId = await calendarDatabase("Nur lesen");
  const day = soon(5);
  await act({ action: "row.create", pageId, cells: { title: "Geheim", start: day } });
  // The viewer connects an account of their own; mapping a database they cannot edit fails.
  const viewerCid = await connect("google", viewer);
  const google = fakeGoogle();
  handlers = [tokenEndpoint(() => ""), google.handler];
  await assert.rejects(async () => await act({ action: "calendarSync.map", connectionId: viewerCid, pageId, viewId: "cal", calendarId: "primary" }, viewer), /Keine Berechtigung/);
  // Losing edit rights later: nothing is pushed, nothing comes in.
  const mid = id();
  await run(
    "INSERT INTO calendar_sync_mappings(id,connection_id,user_id,page_id,view_id,calendar_id,created_at) VALUES(?,?,?,?,?,?,?)",
    mid,
    viewerCid,
    viewer.id,
    pageId,
    "cal",
    "primary",
    Date.now(),
  );
  google.touch({ id: "v1", status: "confirmed", summary: "Von außen", start: { date: day }, end: { date: soon(6) } });
  const result = await sync.syncCalendarMapping(mid);
  assert.deepEqual([result.pushed, result.created], [0, 0]);
  assert.equal(google.events.size, 1);
});

test("an event that comes in takes the view's filter values and stays in the view (#828)", async () => {
  const pageId = await calendarDatabase("Gefiltert");
  const current = await database(pageId);
  await act({
    action: "database.update",
    pageId,
    version: current.version,
    fields: current.fields,
    views: current.views.map((v) => ({ ...v, filters: [], filterGroup: { kind: "group", join: "and", rules: [{ kind: "condition", field: "people", op: "eq", value: owner.id }] } })),
  });
  const cid = (await one<{ id: string }>("SELECT id FROM calendar_connections WHERE user_id=? AND provider='google'", owner.id))!.id;
  const google = fakeGoogle();
  handlers = [tokenEndpoint(() => ""), google.handler];
  const mapping = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: "primary", calendarName: "Owner" })).id;
  google.touch({ id: "f1", status: "confirmed", summary: "Workshop", start: { date: soon(8) }, end: { date: soon(9) } });
  const result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.created, result.pushed], [1, 0]);
  const rid = (await one<{ row_id: string }>("SELECT row_id FROM calendar_sync_items WHERE event_id='f1' AND mapping_id=?", mapping))!.row_id;
  assert.deepEqual([(await cells(rid)).title, (await cells(rid)).people], ["Workshop", owner.id]);
  const { queryRows } = await import("../lib/database");
  const stored = await all<{ id: string; cells: string }>("SELECT * FROM rows WHERE page_id=?", pageId);
  const view = (await database(pageId)).views.find((v) => v.id === "cal")!;
  assert.ok(queryRows(stored.map((r) => ({ ...r, cells: JSON.parse(r.cells) })) as never[], (await database(pageId)).fields, view).some((r) => (r as { id: string }).id === rid));
});

test("Google: an event created although the answer was an error is not created twice", async () => {
  const pageId = await calendarDatabase("Termine Antwort");
  const cid = (await one<{ id: string }>("SELECT id FROM calendar_connections WHERE user_id=? AND provider='google'", owner.id))!.id;
  await run("DELETE FROM calendar_sync_mappings WHERE connection_id=?", cid);
  const google = fakeGoogle();
  let lost = 1;
  const strict: Handler = (r) => {
    const eventId = new URL(r.url).pathname.split("/events/")[1];
    if (r.method === "GET" && eventId) return google.events.has(eventId) ? { status: 200, body: google.events.get(eventId) } : { status: 404, body: {} };
    if (r.method !== "POST" || !r.url.includes("/events")) return;
    const body = JSON.parse(r.body!);
    assert.match(body.id, /^[0-9a-v]{5,1024}$/, "an id Google takes");
    if (google.events.has(body.id)) return { status: 409, body: { error: { errors: [{ reason: "duplicate" }] } } };
    google.touch({ ...body, status: "confirmed" });
    return lost-- > 0 ? { status: 503, body: {} } : { status: 200, body: google.events.get(body.id) };
  };
  handlers = [tokenEndpoint(() => ""), strict, google.handler];
  const rows = [];
  for (const n of [1, 2]) rows.push((await act({ action: "row.create", pageId, cells: { title: `Termin ${n}`, start: `${soon(n)}T08:00Z`, end: `${soon(n)}T09:00Z` } })).id);
  const mapping = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: "primary" })).id;
  assert.equal((await sync.syncCalendarMapping(mapping)).pushed, 2);
  assert.equal(google.events.size, 2);
  let again = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([again.created, again.pushed, google.events.size], [0, 0, 2]);

  // Connected again: the events are still those of the records.
  await act({ action: "calendarSync.unmap", id: mapping });
  const second = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: "primary" })).id;
  again = await sync.syncCalendarMapping(second);
  assert.deepEqual([again.created, again.updated, again.pushed, google.events.size], [0, 0, 0, 2]);
  assert.deepEqual((await all<{ row_id: string }>("SELECT row_id FROM calendar_sync_items WHERE mapping_id=?", second)).map((i) => i.row_id).sort(), [...rows].sort());
  await run("DELETE FROM calendar_sync_mappings WHERE id=?", second);
});

test("Google: a series made of an event while not connected: its occurrences keep their days", async () => {
  const pageId = await calendarDatabase("Termine Serie");
  const cid = (await one<{ id: string }>("SELECT id FROM calendar_connections WHERE user_id=? AND provider='google'", owner.id))!.id;
  await run("DELETE FROM calendar_sync_mappings WHERE connection_id=?", cid);
  const google = fakeGoogle();
  handlers = [tokenEndpoint(() => ""), google.handler];
  const row = (await act({ action: "row.create", pageId, cells: { title: "Training", start: `${soon(5)}T08:00Z`, end: `${soon(5)}T09:00Z` } })).id;
  const map = async () => (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: "primary" })).id;
  const first = await map();
  await sync.syncCalendarMapping(first);
  await act({ action: "calendarSync.unmap", id: first });
  // Each occurrence carries what the event had, listed in any order.
  const [event] = google.events.values();
  google.events.clear();
  for (const days of [19, 5, 12]) google.touch({ ...event, id: `${event.id}_${days}`, recurringEventId: event.id, start: { dateTime: `${soon(days)}T08:00:00Z` }, end: { dateTime: `${soon(days)}T09:00:00Z` } });
  await run("UPDATE rows SET updated_at=? WHERE id=?", nowText(Date.now() + 60_000), row);
  const mapping = await map();
  requests.length = 0;
  const result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.created, result.updated, result.pushed, result.conflicts], [2, 0, 0, 0]);
  assert.ok(requests.every((r) => r.method === "GET"));
  assert.equal((await one<{ event_id: string }>("SELECT event_id FROM calendar_sync_items WHERE mapping_id=? AND row_id=?", mapping, row))!.event_id, `${event.id}_5`);
  await run("DELETE FROM calendar_sync_mappings WHERE id=?", mapping);
});

test("Google: a change it does not allow is left out, a limit on the requests ends the run", async () => {
  const pageId = await calendarDatabase("Termine Nein");
  const cid = (await one<{ id: string }>("SELECT id FROM calendar_connections WHERE user_id=? AND provider='google'", owner.id))!.id;
  await run("DELETE FROM calendar_sync_mappings WHERE connection_id=?", cid);
  const google = fakeGoogle();
  let reason = "forbiddenForNonOrganizer";
  const forbidding: Handler = (r) => (r.method === "PATCH" && r.url.endsWith("/invited") ? { status: 403, body: { error: { errors: [{ reason }] } } } : undefined);
  handlers = [tokenEndpoint(() => ""), forbidding, google.handler];
  // Somebody else's appointment, and one of one's own.
  google.touch({ id: "invited", status: "confirmed", summary: "Einladung", start: { date: soon(4) }, end: { date: soon(5) } });
  const own = (await act({ action: "row.create", pageId, cells: { title: "Eigener", start: soon(6) } })).id;
  const mapping = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: "primary" })).id;
  await sync.syncCalendarMapping(mapping);
  const invited = (await one<{ row_id: string }>("SELECT row_id FROM calendar_sync_items WHERE event_id='invited' AND mapping_id=?", mapping))!.row_id;
  const rename = async (rowId: string, title: string) => await act({ action: "row.update", pageId, rowId, version: await version(rowId), cells: { title } });
  await rename(invited, "Umbenannt");
  await rename(own, "Eigener neu");
  const result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.pushed, result.skipped], [1, 1]);
  assert.ok([...google.events.values()].some((e) => e.summary === "Eigener neu"));
  assert.equal((await sync.calendarSyncStatus(owner, pageId)).mappings[0].lastError, null);

  for (reason of ["quotaExceeded", "rateLimitExceeded"]) await assert.rejects(sync.syncCalendarMapping(mapping), /begrenzt gerade die Anfragen/);
  // Nothing at all taken: the reason is not the number of requests.
  reason = "forbidden";
  for (let i = 0; i < 6; i++) google.touch({ id: `x${i}`, status: "confirmed", summary: `X ${i}`, start: { date: soon(7) }, end: { date: soon(8) } });
  await sync.syncCalendarMapping(mapping);
  handlers = [tokenEndpoint(() => ""), (r) => (r.method === "PATCH" ? { status: 403, body: { error: { errors: [{ reason }] } } } : undefined), google.handler];
  for (const i of await all<{ row_id: string }>("SELECT row_id FROM calendar_sync_items WHERE mapping_id=? AND event_id LIKE 'x%'", mapping)) await rename(i.row_id, "Neu");
  await sync.syncCalendarMapping(mapping);
  assert.equal((await sync.calendarSyncStatus(owner, pageId)).mappings[0].lastError, "Der Kalenderanbieter meldet einen Fehler.");
  await run("DELETE FROM calendar_sync_mappings WHERE id=?", mapping);
});

/* ---------- Microsoft ---------- */

test("Microsoft Graph: delta link, UTC times, all-day events and removals", async () => {
  const pageId = await calendarDatabase("Termine Outlook");
  const cid = await connect("microsoft");
  const events = new Map<string, Record<string, any>>();
  let delta: Record<string, any>[] = [];
  let n = 0,
    lost = 0;
  const graph: Handler = (r) => {
    if (!r.url.startsWith("https://graph.microsoft.com/v1.0/")) return;
    if (!r.url.includes("/me/calendars?") && r.method !== "DELETE") assert.match(r.headers.prefer || "", /outlook\.timezone="UTC"/);
    const url = new URL(r.url);
    if (url.pathname.endsWith("/me/calendars")) return { status: 200, body: { value: [{ id: "cal-1", name: "Kalender", canEdit: true, isDefaultCalendar: true }, { id: "ro", name: "Feiertage", canEdit: false }] } };
    if (url.pathname.endsWith("/calendarView/delta") || url.searchParams.has("$deltatoken")) {
      const value = url.searchParams.has("$deltatoken") ? delta : [...events.values()];
      delta = [];
      return { status: 200, body: { value, "@odata.deltaLink": `https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=t${++n}` } };
    }
    if (r.method === "POST") {
      const body = JSON.parse(r.body!);
      assert.ok(body.transactionId);
      if ([...events.values()].some((e) => e.transactionId === body.transactionId)) return { status: 409, body: {} };
      const e = { ...body, id: `m${++n}`, lastModifiedDateTime: new Date().toISOString() };
      events.set(e.id, e);
      delta.push(e);
      return lost-- > 0 ? { status: 503, body: {} } : { status: 201, body: e };
    }
    const eventId = decodeURIComponent(url.pathname.split("/me/events/")[1] || "");
    if (r.method === "DELETE") {
      events.delete(eventId);
      delta.push({ id: eventId, "@removed": { reason: "deleted" } });
      return { status: 204 };
    }
  };
  handlers = [tokenEndpoint(() => ""), graph];
  assert.deepEqual((await sync.listExternalCalendars(owner, cid)).map((c) => c.name), ["Kalender"]);
  const day = soon(2);
  events.set("x1", {
    id: "x1",
    subject: "Kundentermin",
    body: { contentType: "text", content: "Agenda folgt" },
    isAllDay: false,
    start: { dateTime: `${day}T07:30:00.0000000`, timeZone: "UTC" },
    end: { dateTime: `${day}T08:15:00.0000000`, timeZone: "UTC" },
    lastModifiedDateTime: new Date().toISOString(),
    attendees: [{ emailAddress: { address: "Viewer@test.invalid", name: "Viewer" }, type: "required" }, { emailAddress: { address: "guest@example.test", name: "Gast" } }],
  });
  const local = (await act({ action: "row.create", pageId, cells: { title: "Messe", start: soon(7), end: soon(8) } })).id;
  const mapping = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: "cal-1" })).id;
  let result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.created, result.pushed], [1, 1]);
  const customer = (await one<{ row_id: string }>("SELECT row_id FROM calendar_sync_items WHERE event_id='x1'"))!.row_id;
  assert.deepEqual([(await cells(customer)).title, (await cells(customer)).start, (await cells(customer)).end], ["Kundentermin", `${day}T07:30Z`, `${day}T08:15Z`]);
  assert.deepEqual((await sync.syncedAttendees(customer)).map((a) => a.email), ["viewer@test.invalid", "guest@example.test"]);
  const fair = [...events.values()].find((e) => e.subject === "Messe")!;
  assert.deepEqual([fair.isAllDay, fair.start.dateTime, fair.end.dateTime, fair.start.timeZone], [true, `${soon(7)}T00:00:00`, `${soon(9)}T00:00:00`, "UTC"]);
  assert.ok(fair.body.content.includes(`row=${local}`));
  // The echo of the created event changes nothing.
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.created, result.updated, result.pushed], [0, 0, 0]);
  // Created although the answer was an error: sent again, Outlook says it is
  // there without its id. The next run finds the record in the event.
  const extra = (await act({ action: "row.create", pageId, cells: { title: "Abbau", start: soon(9), end: soon(9) } })).id;
  lost = 1;
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.pushed, result.conflicts], [0, 1]);
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.created, result.pushed, result.conflicts], [0, 0, 0]);
  assert.equal([...events.values()].filter((e) => e.subject === "Abbau").length, 1);
  assert.ok(await one("SELECT 1 FROM calendar_sync_items WHERE mapping_id=? AND row_id=?", mapping, extra));
  await act({ action: "row.delete", pageId, rowId: extra });
  await sync.syncCalendarMapping(mapping);
  // Removed in Outlook.
  events.delete("x1");
  delta.push({ id: "x1", "@removed": { reason: "deleted" } });
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.deleted, 1);
  // The status lists the mapping for the settings.
  const status = await sync.calendarSyncStatus(owner, pageId);
  assert.equal(status.mappings[0].events, 1);
  assert.ok(status.providers.every((p) => p.configured));
  // Disconnecting removes the mappings.
  await act({ action: "calendarSync.disconnect", connectionId: cid });
  assert.equal(await one("SELECT 1 FROM calendar_sync_mappings WHERE id=?", mapping), undefined);
});

/* ---------- Meeting notes ---------- */

test("meeting notes from a synced record and from an ICS event", async () => {
  const pageId = await calendarDatabase("Meetings");
  const journalId = (await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Journal", kind: "journal" })).id;
  const journal = (await one<Page>("SELECT * FROM pages WHERE id=?", journalId))!;
  const date = "2026-10-06";
  const dayId = (await rollJournal(owner, journal, date, date)).dayId;
  const rowId = (await act({ action: "row.create", pageId, cells: { title: "Jour fixe", start: `${date}T08:00Z`, end: `${date}T09:00Z`, people: [owner.id] } })).id;
  // Attendees known from the calendar (lib/calendar-sync.ts).
  const mid = id();
  const cid = (await one<{ id: string }>("SELECT id FROM calendar_connections WHERE user_id=?", owner.id))!.id;
  await run("INSERT INTO calendar_sync_mappings(id,connection_id,user_id,page_id,view_id,calendar_id,created_at) VALUES(?,?,?,?,?,?,?)", mid, cid, owner.id, pageId, "cal", "notes-cal", Date.now());
  await run(
    "INSERT INTO calendar_sync_items(mapping_id,row_id,event_id,hash,attendees,synced_at) VALUES(?,?,?,?,?,?)",
    mid,
    rowId,
    "e1",
    "h",
    JSON.stringify([{ email: "viewer@test.invalid", name: "V" }, { email: "extern@example.test", name: "Extern" }]),
    Date.now(),
  );
  const note = await act({ action: "meeting.note", pageId: dayId, zone: "Europe/Berlin", event: { title: "ignored", start: `${date}T08:00Z`, end: `${date}T09:00Z`, timed: true, pageId, rowId } });
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", note.id))!;
  assert.equal(page.parent_id, journalId);
  assert.equal(page.title, "Jour fixe – 06.10.2026");
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", note.id))!.html;
  assert.match(html, /10:00–11:00/);
  assert.ok(html.includes(`data-mention="${owner.id}"`));
  assert.ok(html.includes(`data-mention="${viewer.id}"`));
  assert.ok(html.includes("Extern &lt;extern@example.test&gt;"));
  assert.ok(html.includes(`href="/#page=${pageId}&amp;row=${rowId}"`));
  for (const heading of ["Teilnehmende", "Agenda", "Notizen", "Aufgaben"]) assert.ok(html.includes(`<h2>${heading}</h2>`), heading);
  // A meeting block for the appointment (#199), and a reminder 5 minutes
  // before it starts for whoever created the note.
  assert.match(html, /data-meeting="[0-9a-f-]{36}"[^>]*data-meeting-start="[^"]*T08:00Z"/);
  const reminder = (await one<{ user_id: string; remind_at: number; page_id: string }>("SELECT user_id,remind_at,page_id FROM meeting_reminders WHERE page_id=?", note.id))!;
  assert.equal(reminder.user_id, owner.id);
  assert.equal(reminder.remind_at, Date.parse(`${date}T08:00Z`) - 5 * 60_000);
  // Asked again: the same note.
  assert.deepEqual(await act({ action: "meeting.note", pageId: dayId, event: { start: date, pageId, rowId } }), { id: note.id, existing: true });
  // The day lists the note next to the appointment.
  const day = (await one<Page>("SELECT * FROM pages WHERE id=?", dayId))!;
  const listed = await withMeetingNotes(owner, day, [{ title: "Jour fixe", start: `${date}T08:00Z`, end: "", timed: true, source: "Meetings", pageId, rowId }]);
  assert.equal(listed[0].noteId, note.id);

  // A task with an assignee in the note shows up in "Meine Aufgaben".
  const withTask = html.replace(
    '<li data-type="taskItem" data-checked="false"><label><input type="checkbox"></label><div><p></p></div></li>',
    `<li data-type="taskItem" data-checked="false"><label><input type="checkbox"></label><div><p>Protokoll schicken <span data-mention="${viewer.id}" class="mention">@viewer</span></p></div></li>`,
  );
  assert.notEqual(withTask, html);
  const { htmlState } = await import("../lib/document-server");
  const { indexPageTasks } = await import("../lib/doc-tasks");
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", withTask, htmlState(withTask), note.id);
  await indexPageTasks(note.id, false);
  assert.deepEqual((await myTasks(viewer, wid)).map((t) => t.text), ["Protokoll schicken @viewer"]);

  // An ICS event: UID and attendees from the feed.
  const ics = parseIcs(
    [
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "UID:abc-123@example.test",
      "DTSTART:20261006T120000Z",
      "DTEND:20261006T130000Z",
      "SUMMARY:Review",
      'ATTENDEE;CN="Owner";ROLE=REQ-PARTICIPANT:mailto:owner@test.invalid',
      "ATTENDEE;CN=Fremd:mailto:fremd@example.test",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"),
  );
  const [event] = icsEventsOn(ics, date, "Europe/Berlin");
  assert.equal(event.uid, "abc-123@example.test");
  assert.deepEqual(event.attendees, [
    { email: "owner@test.invalid", name: "Owner" },
    { email: "fremd@example.test", name: "Fremd" },
  ]);
  const icsNote = await act({ action: "meeting.note", pageId: dayId, zone: "Europe/Berlin", event });
  const icsHtml = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", icsNote.id))!.html;
  assert.ok(icsHtml.includes(`data-mention="${owner.id}"`));
  assert.ok(icsHtml.includes("Fremd &lt;fremd@example.test&gt;"));
  assert.equal((await withMeetingNotes(owner, day, [event]))[0].noteId, icsNote.id);
  // Readers of the journal cannot create notes in it.
  await assert.rejects(async () => await act({ action: "meeting.note", pageId: dayId, event }, viewer), /Keine Berechtigung|nicht gefunden/);
});

test("the template catalogue has the meeting note", async () => {
  const { templateCatalog } = await import("../lib/template-catalog");
  const { templateCatalogEn } = await import("../lib/template-catalog-en");
  assert.equal(templateCatalog.meetingNote.name, "Besprechungsnotiz");
  assert.equal(templateCatalogEn.meetingNote.name, "Meeting note");
  assert.match(templateCatalog.meetingNote.html!, /data-type="taskList"/);
});
