// Device calendars (lib/device-calendars.ts): the apps bring a calendar of
// the phone or Mac into a database – made on the first sync in the
// person's private space, records upserted by uid, removed only within the
// range sent, the device's properties read-only, disconnecting keeps the
// database; the route takes the device token, refuses other workspaces,
// too many events and too many requests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Identity, Page, View } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-device-calendars-"));
const { id, one, all, run } = await import("../lib/db");
const { command, database, pageData } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { registerMobileDevice } = await import("../lib/mobile-devices");
const { syncDeviceCalendar, deviceCalendarLinks, deviceCalendarSpaces, unlinkDeviceCalendar, mergeDeviceCalendars, setDeviceCalendarColor, eventTimes, safeUrl } = await import("../lib/device-calendars");
const { withContentLocale } = await import("../lib/content-locale");
const route = await import("../app/api/device-calendars/[[...path]]/handler");

async function account(name: string) {
  const uid = id(),
    token = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", token, uid, "[]", Date.now() + 3600000);
  return { user: { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity, token };
}
const anna = await account("Anna"),
  ben = await account("Ben"),
  gast = await account("Gast"),
  stranger = await account("Fremd");
const wid = await createWorkspace(anna.user.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.user.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, gast.user.id, "editor");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gast.user.id);
const other = await createWorkspace(stranger.user.id, "Elsewhere");

// A fixed range, never today's date: 1 March … 1 May 2031.
const RANGE = { start: "2031-03-01T00:00:00Z", end: "2031-05-01T00:00:00Z" };
const source = (calendarId = "cal-home", deviceId = "device-anna-iphone") => ({ deviceId, deviceName: "Annas iPhone", platform: "ios" as const, calendarId, title: "Privat", account: "iCloud" });
type Ev = { uid: string; title: string; start: string; end: string; allDay?: boolean; location?: string; notes?: string; url?: string; timeZone?: string };
const sync = (user: Identity, events: Ev[], extra: Record<string, unknown> = {}) =>
  withContentLocale("de", () => syncDeviceCalendar(user, { workspaceId: wid, source: source(), range: RANGE, events, ...extra }));
const rowsOf = async (pageId: string) =>
  (await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=? ORDER BY position", pageId)).map((r) => ({ ...(JSON.parse(r.cells) as Record<string, unknown>), id: r.id }) as Record<string, unknown> & { id: string });
const versionOf = async (rowId: string) => (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rowId))!.version;

const dentist: Ev = { uid: "evt-1@2031-03-10", title: "Zahnarzt", start: "2031-03-10T09:00:00+01:00", end: "2031-03-10T10:00:00+01:00", location: "Praxis Dr. Weiß", notes: "Karte mitnehmen", url: "https://example.test/termin" };
const holiday: Ev = { uid: "evt-2@2031-04-01", title: "Urlaub", start: "2031-04-01", end: "2031-04-04", allDay: true };
const standup: Ev = { uid: "evt-3@2031-03-12", title: "Standup", start: "2031-03-12T10:00:00", end: "2031-03-12T10:15:00", timeZone: "Europe/Berlin" };

test("times: all-day with its last day, timed as UTC minutes, local times in their zone", () => {
  assert.deepEqual(eventTimes({ start: "2031-04-01", end: "2031-04-04", allDay: true }).end, "2031-04-03");
  assert.equal(eventTimes({ start: "2031-04-01", end: "2031-04-02", allDay: true }).end, "2031-04-01");
  assert.equal(eventTimes({ start: "2031-03-10T09:00:00+01:00", end: "2031-03-10T10:00:00+01:00", allDay: false }).start, "2031-03-10T08:00Z");
  assert.equal(eventTimes({ start: "2031-03-12T10:00:00", end: "2031-03-12T10:15:00", allDay: false, timeZone: "Europe/Berlin" }).start, "2031-03-12T09:00Z");
  // An end before the start is the start.
  assert.equal(eventTimes({ start: "2031-03-10T09:00:00Z", end: "2031-03-10T08:00:00Z", allDay: false }).end, "2031-03-10T09:00Z");
  assert.throws(() => eventTimes({ start: "gestern", end: "heute", allDay: false }), /Ungültige Anfrage/);
});

test("links: only http(s), at most 2000 characters", () => {
  assert.equal(safeUrl("https://example.test/a?b=1"), "https://example.test/a?b=1");
  assert.equal(safeUrl("http://example.test"), "http://example.test");
  for (const bad of ["javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,x", "file:///etc/passwd", "ftp://example.test", "not a url", `https://example.test/${"a".repeat(2000)}`, null, undefined, ""])
    assert.equal(safeUrl(bad), "");
});

let databaseId = "";
test("the first sync makes a calendar database in the private space; later ones update by uid", async () => {
  const first = await sync(anna.user, [dentist, holiday, standup]);
  assert.deepEqual({ ...first, databaseId: "" }, { databaseId: "", created: 3, updated: 0, removed: 0, unchanged: 0, databaseCreated: true });
  databaseId = first.databaseId;
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", databaseId))!;
  assert.equal(page.title, "Privat (Annas iPhone)");
  assert.equal(page.kind, "database");
  const space = (await one<{ visibility: string; owner_id: string; encrypted: number | null }>("SELECT visibility,owner_id,encrypted FROM spaces WHERE id=?", page.space_id))!;
  assert.equal(space.visibility, "private");
  assert.equal(space.owner_id, anna.user.id);
  const db = await database(databaseId);
  assert.deepEqual(db.fields.map((f: { id: string; type: string }) => [f.id, f.type]), [["title", "text"], ["start", "date"], ["end", "date"], ["location", "text"], ["notes", "text"], ["url", "url"]]);
  assert.deepEqual(db.fields.map((f: { name: string }) => f.name).slice(0, 5), ["Titel", "Datum", "Ende", "Ort", "Notizen"]);
  const calendar = (db.views as View[])[0];
  assert.equal(calendar.type, "calendar");
  assert.equal(calendar.dateField, "start");
  assert.equal(calendar.endDateField, "end");
  const rows = await rowsOf(databaseId);
  const tooth = rows.find((r) => r.title === "Zahnarzt")!;
  assert.equal(tooth.start, "2031-03-10T08:00Z");
  assert.equal(tooth.end, "2031-03-10T09:00Z");
  assert.equal(tooth.location, "Praxis Dr. Weiß");
  assert.equal(tooth.notes, "Karte mitnehmen");
  assert.equal(tooth.url, "https://example.test/termin");
  const away = rows.find((r) => r.title === "Urlaub")!;
  assert.deepEqual([away.start, away.end], ["2031-04-01", "2031-04-03"]);

  // The same events again: nothing changes; a changed one is updated in place.
  const again = await sync(anna.user, [dentist, holiday, standup]);
  assert.deepEqual([again.databaseId, again.created, again.updated, again.removed, again.unchanged, again.databaseCreated], [databaseId, 0, 0, 0, 3, false]);
  const moved = await sync(anna.user, [{ ...dentist, title: "Zahnarzt (verschoben)", start: "2031-03-11T09:00:00+01:00", end: "2031-03-11T09:30:00+01:00" }, holiday, standup]);
  assert.deepEqual([moved.created, moved.updated, moved.unchanged], [0, 1, 2]);
  const after = (await rowsOf(databaseId)).find((r) => r.id === tooth.id)!;
  assert.equal(after.title, "Zahnarzt (verschoben)");
  assert.equal(after.start, "2031-03-11T08:00Z");
  assert.equal((await rowsOf(databaseId)).length, 3);
  // A link that is not http(s) is dropped.
  const moved2 = { ...dentist, title: "Zahnarzt (verschoben)", start: "2031-03-11T09:00:00+01:00", end: "2031-03-11T09:30:00+01:00" };
  await sync(anna.user, [{ ...holiday, url: "https://example.test/urlaub" }, moved2, standup]);
  assert.equal((await rowsOf(databaseId)).find((r) => r.title === "Urlaub")!.url, "https://example.test/urlaub");
  await sync(anna.user, [{ ...holiday, url: "javascript:alert(1)" }, moved2, standup]);
  assert.equal((await rowsOf(databaseId)).find((r) => r.title === "Urlaub")!.url, "");
  // The person's links.
  const links = await deviceCalendarLinks(anna.user);
  assert.equal(links.length, 1);
  assert.deepEqual(
    { ...links[0], lastSync: typeof links[0].lastSync },
    { deviceId: "device-anna-iphone", deviceName: "Annas iPhone", platform: "ios", calendarId: "cal-home", title: "Privat", color: null, customColor: null, account: "iCloud", workspaceId: wid, databaseId, databaseTitle: "Privat (Annas iPhone)", lastSync: "number", count: 3, standby: false },
  );
  assert.deepEqual(await deviceCalendarLinks(ben.user), []);
});

test("the colour: the device's until the owner chooses one, which no sync overwrites", async () => {
  const { homeData } = await import("../lib/home-widgets");
  const ids = { deviceId: "device-anna-iphone", calendarId: "cal-home" };
  const events = [{ ...holiday }, { ...dentist, title: "Zahnarzt (verschoben)", start: "2031-03-11T09:00:00+01:00", end: "2031-03-11T09:30:00+01:00" }, standup];
  const shown = async () => ((await pageData(anna.user, databaseId)) as { deviceCalendar?: { color: string | null } }).deviceCalendar!.color;
  const agenda = async () => {
    const answer = await homeData(anna.user, { workspaceId: wid, today: "2031-03-11", zone: "Europe/Berlin", widgets: ["list", "month"].map((display) => ({ id: display, kind: "calendar", config: { display, range: "week", tasks: false, sources: [{ pageId: databaseId, viewId: "calendar" }] } })) });
    return answer.widgets.map((w) => [...new Set(((w.ok ? w.data.items : []) as { color?: string }[]).map((i) => i.color))]);
  };
  assert.equal(await shown(), null);
  assert.deepEqual(await agenda(), [[undefined], [undefined]]);
  await sync(anna.user, events, { source: { ...source(), color: "#FF9500" } });
  assert.equal(await shown(), "#ff9500");
  assert.deepEqual(await agenda(), [["#ff9500"], ["#ff9500"]]);
  assert.deepEqual(await setDeviceCalendarColor(anna.user, { ...ids, color: "#34C759" }), { ok: true, customColor: "#34c759" });
  await sync(anna.user, events, { source: { ...source(), color: "#ff2d55" } });
  assert.equal(await shown(), "#34c759");
  assert.deepEqual(await agenda(), [["#34c759"], ["#34c759"]]);
  const [link] = await deviceCalendarLinks(anna.user);
  assert.deepEqual([link.color, link.customColor], ["#ff2d55", "#34c759"]);
  // Back to the device's, as it is now.
  await setDeviceCalendarColor(anna.user, { ...ids, color: null });
  assert.equal(await shown(), "#ff2d55");
  // Only the owner, only a plain colour, no reading token.
  await assert.rejects(async () => await setDeviceCalendarColor(ben.user, { ...ids, color: "#000000" }), (e: { status?: number }) => e.status === 404);
  for (const color of ["red", "#fff", "#12345678", "url(x)", "#12345g"]) await assert.rejects(async () => await setDeviceCalendarColor(anna.user, { ...ids, color }));
  await assert.rejects(async () => await setDeviceCalendarColor({ ...anna.user, apiScope: "read" }, { ...ids, color: "#000000" }), (e: { status?: number }) => e.status === 403);
  assert.equal(await shown(), "#ff2d55");
  await sync(anna.user, events);
});

test("events missing from the device are removed – only within the range sent", async () => {
  // A later range without the dentist (March): only April is looked at.
  const april = await sync(anna.user, [holiday], { range: { start: "2031-04-01T00:00:00Z", end: "2031-05-01T00:00:00Z" } });
  assert.equal(april.removed, 0);
  assert.equal((await rowsOf(databaseId)).length, 3);
  // March without the standup: it goes (to the trash), the dentist stays.
  const march = await sync(anna.user, [{ ...dentist, title: "Zahnarzt (verschoben)", start: "2031-03-11T09:00:00+01:00", end: "2031-03-11T09:30:00+01:00" }], {
    range: { start: "2031-03-01T00:00:00Z", end: "2031-04-01T00:00:00Z" },
  });
  assert.equal(march.removed, 1);
  assert.deepEqual((await rowsOf(databaseId)).map((r) => r.title).sort(), ["Urlaub", "Zahnarzt (verschoben)"]);
  assert.equal((await deviceCalendarLinks(anna.user))[0].count, 2);
});

test("a split list: an event across both halves stays, each half removes only its own", async () => {
  const across: Ev = { uid: "evt-across@2031-03-31", title: "Messe", start: "2031-03-30", end: "2031-04-03", allDay: true };
  const halfA = { start: "2031-03-01T00:00:00Z", end: "2031-04-01T00:00:00Z" },
    halfB = { start: "2031-04-01T00:00:00Z", end: "2031-05-01T00:00:00Z" };
  const tooth = { ...dentist, title: "Zahnarzt (verschoben)", start: "2031-03-11T09:00:00+01:00", end: "2031-03-11T09:30:00+01:00" };
  const a = await sync(anna.user, [tooth, across], { range: halfA });
  assert.deepEqual([a.created, a.removed], [1, 0]);
  const b = await sync(anna.user, [holiday, across], { range: halfB });
  assert.deepEqual([b.created, b.updated, b.removed, b.unchanged], [0, 0, 0, 2]);
  // The desktop sends each part only with the events starting in it: the
  // second half without it removes nothing (it starts in the first).
  const onlyB = await sync(anna.user, [holiday], { range: halfB });
  assert.equal(onlyB.removed, 0);
  assert.equal((await rowsOf(databaseId)).filter((r) => r.title === "Messe").length, 1);
  // Gone from the device: the first half that no longer has it removes it.
  const gone = await sync(anna.user, [tooth], { range: halfA });
  assert.equal(gone.removed, 1);
  assert.equal((await rowsOf(databaseId)).filter((r) => r.title === "Messe").length, 0);
});

test("the device's properties are read-only in Flowplan; others stay editable", async () => {
  const rows = await rowsOf(databaseId);
  const tooth = rows.find((r) => String(r.title).startsWith("Zahnarzt"))!;
  for (const cells of [{ title: "Anders" }, { start: "2031-03-20" }, { location: "" }, { notes: "x" }])
    await assert.rejects(async () => await withContentLocale("de", async () => command(anna.user, { action: "row.update", pageId: databaseId, rowId: tooth.id, version: await versionOf(tooth.id), cells })), /Gerätekalender/);
  // A property of their own stays editable.
  const db = await database(databaseId);
  await command(anna.user, { action: "database.update", pageId: databaseId, version: db.version, fields: [...db.fields, { id: "mine", name: "Mitbringen", type: "text" }], views: db.views });
  await command(anna.user, { action: "row.update", pageId: databaseId, rowId: tooth.id, version: await versionOf(tooth.id), cells: { mine: "Versichertenkarte" } });
  assert.equal((await rowsOf(databaseId)).find((r) => r.id === tooth.id)!.mine, "Versichertenkarte");
  // The sync keeps the person's own property.
  const changed = await sync(anna.user, [{ ...dentist, title: "Zahnarzt (neu)", start: "2031-03-11T09:00:00+01:00", end: "2031-03-11T09:30:00+01:00" }, holiday]);
  assert.equal(changed.updated, 1);
  const now = (await rowsOf(databaseId)).find((r) => r.id === tooth.id)!;
  assert.deepEqual([now.title, now.mine], ["Zahnarzt (neu)", "Versichertenkarte"]);
  // The database view knows which records the device keeps.
  const data = (await pageData(anna.user, databaseId)) as { deviceCalendar?: { title: string; deviceName: string; fields: string[]; rows: string[] } };
  assert.equal(data.deviceCalendar!.title, "Privat");
  assert.equal(data.deviceCalendar!.deviceName, "Annas iPhone");
  assert.ok(data.deviceCalendar!.rows.includes(tooth.id));
  assert.ok(data.deviceCalendar!.fields.includes("start"));
});

test("only members who may write, only into their own link's database", async () => {
  // A workspace the person is not in.
  await assert.rejects(async () => await withContentLocale("de", () => syncDeviceCalendar(anna.user, { workspaceId: other, source: source("cal-x"), range: RANGE, events: [] })), /Keine Berechtigung/);
  // Guests and read tokens write nothing.
  await assert.rejects(async () => await withContentLocale("de", () => syncDeviceCalendar(gast.user, { workspaceId: wid, source: source("cal-g", "device-gast"), range: RANGE, events: [] })), /Gäste/);
  await assert.rejects(async () => await withContentLocale("de", () => syncDeviceCalendar({ ...anna.user, apiScope: "read" }, { workspaceId: wid, source: source(), range: RANGE, events: [] })), /nur lesen/);
  // Ben syncs a calendar with the same ids: a database of his own, Anna's untouched.
  const his = await withContentLocale("de", () => syncDeviceCalendar(ben.user, { workspaceId: wid, source: source(), range: RANGE, events: [standup] }));
  assert.notEqual(his.databaseId, databaseId);
  assert.equal(his.databaseCreated, true);
  assert.deepEqual((await rowsOf(his.databaseId)).map((r) => r.title), ["Standup"]);
  assert.equal((await rowsOf(databaseId)).length, 2);
  // A linked calendar stays in its workspace.
  await run("INSERT INTO members VALUES(?,?,?)", other, anna.user.id, "editor");
  await assert.rejects(async () => await withContentLocale("de", () => syncDeviceCalendar(anna.user, { workspaceId: other, source: source(), range: RANGE, events: [] })), /anderen Arbeitsbereich/);
  // Input limits: the range, the events.
  await assert.rejects(async () => await sync(anna.user, [], { range: { start: RANGE.end, end: RANGE.start } }), /Zeitraum/);
  await assert.rejects(async () => await sync(anna.user, [], { range: { start: "2031-01-01T00:00:00Z", end: "2034-01-01T00:00:00Z" } }), /Zeitraum/);
  const many = Array.from({ length: 5001 }, (_, i) => ({ ...standup, uid: `u${i}` }));
  await assert.rejects(async () => await sync(anna.user, many));
});

test("the space of a new database: the one chosen, only where the person may write (#1887)", async () => {
  const acc = await account("Dora");
  await run("INSERT INTO members VALUES(?,?,?)", wid, acc.user.id, "editor");
  const make = async (user: Identity, name: string, extra: Record<string, unknown> = {}) => ((await command(user, { action: "space.create", workspaceId: wid, name, ...extra })) as { id: string }).id;
  const shared = await make(anna.user, "Termine"),
    hidden = await make(anna.user, "Annas Bereich", { private: true }),
    secret = await make(acc.user, "Tresor", { private: true });
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", secret);
  const elsewhere = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? LIMIT 1", other))!.id;
  const names = (await deviceCalendarSpaces(acc.user, wid)).map((s) => s.name);
  assert.ok(names.includes("Termine"));
  assert.ok(!names.includes("Annas Bereich") && !names.includes("Tresor"));
  await assert.rejects(async () => await deviceCalendarSpaces(gast.user, wid), (e: { status?: number }) => e.status === 403);
  await assert.rejects(async () => await deviceCalendarSpaces(stranger.user, wid));
  const into = (spaceId: string, calendar = "cal-dora", extra: Record<string, unknown> = {}) => sync(acc.user, [holiday], { source: source(calendar, "device-dora-phone"), spaceId, ...extra });
  // Refused without leaving a link or a database behind.
  for (const bad of [hidden, elsewhere, id()]) await assert.rejects(async () => await into(bad), (e: { status?: number; message?: string }) => e.status === 409 && /Bereich nicht gefunden/.test(e.message ?? ""));
  await assert.rejects(async () => await into(secret), (e: { status?: number }) => e.status === 409);
  assert.equal((await deviceCalendarLinks(acc.user)).length, 0);
  const spaceOf = async (pageId: string) => (await one<{ space_id: string }>("SELECT space_id FROM pages WHERE id=?", pageId))!.space_id;
  const first = await into(shared);
  assert.equal(await spaceOf(first.databaseId), shared);
  // Later syncs leave the database where it is, whatever they name.
  const again = await into(hidden);
  assert.equal(again.databaseId, first.databaseId);
  assert.equal(await spaceOf(first.databaseId), shared);
  // Without a space: the person's own private one, as before.
  const own = await sync(acc.user, [holiday], { source: source("cal-dora-2", "device-dora-phone") });
  assert.equal((await one<{ owner_id: string }>("SELECT owner_id FROM spaces WHERE id=?", await spaceOf(own.databaseId)))!.owner_id, acc.user.id);
  // Connected again: the space chosen then.
  await unlinkDeviceCalendar(acc.user, { deviceId: "device-dora-phone", calendarId: "cal-dora-2" });
  const restarted = await into(shared, "cal-dora-2", { restart: true });
  assert.equal(await spaceOf(restarted.databaseId), shared);
});

test("the route: device token, input and limits", async () => {
  const acc = await account("Carla");
  await run("INSERT INTO members VALUES(?,?,?)", wid, acc.user.id, "editor");
  const { deviceToken } = await registerMobileDevice(acc.user, acc.token, { installationId: randomUUID(), platform: "android" });
  const ctx = (path?: string[]) => ({ params: Promise.resolve(path ? { path } : {}) });
  const body = (events: Ev[] = [holiday]) => JSON.stringify({ workspaceId: wid, source: { ...source("cal-carla", "device-carla-pixel"), platform: "android" }, range: RANGE, events });
  const post = (authorization: string | null, text: string, path = ["sync"]) =>
    route.POST(new Request(`http://localhost/api/device-calendars/${path.join("/")}`, { method: "POST", headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) }, body: text }), ctx(path));
  assert.equal((await post("Bearer fpd_notavalidtokenatallxxxxxxxxxxxx", body())).status, 401);
  const ok = await post(`Bearer ${deviceToken}`, body());
  assert.equal(ok.status, 200);
  const answer = (await ok.json()) as { databaseId: string; created: number; updated: number; removed: number };
  assert.equal(answer.created, 1);
  assert.equal(typeof answer.databaseId, "string");
  // The spaces to choose from.
  const spaces = async (query: string) => await route.GET(new Request(`http://localhost/api/device-calendars/spaces${query}`, { headers: { authorization: `Bearer ${deviceToken}` } }), ctx(["spaces"]));
  assert.ok(Array.isArray(((await (await spaces(`?workspaceId=${wid}`)).json()) as { spaces: unknown[] }).spaces));
  assert.equal((await spaces("")).status, 400);
  // Unknown paths, bad input.
  assert.equal((await post(`Bearer ${deviceToken}`, body(), ["nope"])).status, 404);
  assert.equal((await post(`Bearer ${deviceToken}`, "{not json")).status, 400);
  assert.equal((await post(`Bearer ${deviceToken}`, JSON.stringify({ workspaceId: wid }))).status, 400);
  // Too large a body.
  const huge = await route.POST(
    new Request("http://localhost/api/device-calendars/sync", { method: "POST", headers: { authorization: `Bearer ${deviceToken}`, "content-length": String(13 * 1024 * 1024) }, body: "{}" }),
    ctx(["sync"]),
  );
  assert.equal(huge.status, 413);
  // The list with the device token.
  const list = await route.GET(new Request("http://localhost/api/device-calendars", { headers: { authorization: `Bearer ${deviceToken}` } }), ctx());
  assert.equal(list.status, 200);
  const links = (await list.json()) as { calendarId: string; count: number; platform: string }[];
  assert.deepEqual(links.map((l) => [l.calendarId, l.count, l.platform]), [["cal-carla", 1, "android"]]);
  // Too many requests in a minute.
  let limited = 0;
  for (let i = 0; i < 70 && !limited; i++) if ((await post(`Bearer ${deviceToken}`, body())).status === 429) limited = i;
  assert.ok(limited > 0, "the limit answers 429");
  // Disconnect with DELETE.
  const gone = await route.DELETE(
    new Request("http://localhost/api/device-calendars", { method: "DELETE", headers: { authorization: `Bearer ${deviceToken}` }, body: JSON.stringify({ deviceId: "device-carla-pixel", calendarId: "cal-carla" }) }),
    ctx(),
  );
  assert.equal(gone.status, 200);
  assert.deepEqual(await gone.json(), { ok: true, databaseId: answer.databaseId, databaseKept: true });
});

test("disconnecting keeps the database as a normal one; deleting the database unlinks", async () => {
  const before = (await rowsOf(databaseId)).length;
  const result = await unlinkDeviceCalendar(anna.user, { deviceId: "device-anna-iphone", calendarId: "cal-home" });
  assert.deepEqual(result, { ok: true, databaseId, databaseKept: true });
  assert.equal((await one<Page>("SELECT * FROM pages WHERE id=?", databaseId))!.deleted_at, null);
  assert.equal((await rowsOf(databaseId)).length, before);
  assert.deepEqual(await deviceCalendarLinks(anna.user), []);
  // Its records are editable again.
  const row = (await rowsOf(databaseId))[0];
  await command(anna.user, { action: "row.update", pageId: databaseId, rowId: row.id, version: await versionOf(row.id), cells: { title: "Jetzt meins" } });
  // The app's next sync is refused until it connects again (a new database).
  await assert.rejects(async () => await sync(anna.user, [holiday]), (e: { status?: number }) => e.status === 410);
  const fresh = await sync(anna.user, [holiday], { restart: true });
  assert.equal(fresh.databaseCreated, true);
  assert.notEqual(fresh.databaseId, databaseId);
  // Deleting that database (to the trash) unlinks it as well.
  await command(anna.user, { action: "page.delete", pageId: fresh.databaseId });
  await assert.rejects(async () => await sync(anna.user, [holiday]), (e: { status?: number }) => e.status === 410);
  assert.deepEqual(await deviceCalendarLinks(anna.user), []);
  assert.equal((await all("SELECT 1 FROM device_calendar_items i JOIN device_calendar_links l ON l.id=i.link_id WHERE l.user_id=?", anna.user.id)).length, 0);
  await assert.rejects(async () => await unlinkDeviceCalendar(anna.user, { deviceId: "device-anna-iphone", calendarId: "cal-home" }), /Nicht gefunden/);
});

test("merged calendars: one database, one device brings the events, the other steps in (#1757)", async () => {
  const phone = { deviceId: "device-ben-iphone", calendarId: "cal-ben" },
    mac = { deviceId: "device-ben-mac", calendarId: "cal-ben-mac" };
  const from = (at: typeof phone, deviceName: string, events: Ev[], extra: Record<string, unknown> = {}) =>
    sync(ben.user, events, { source: { ...at, deviceName, platform: "ios", title: "Privat", account: "iCloud" }, ...extra });
  // The same events, with ids of each device's own.
  const own = (events: Ev[], device: string) => events.map((e) => ({ ...e, uid: `${device}-${e.uid}` }));
  const a = await from(phone, "Bens iPhone", own([dentist, holiday], "p"));
  const b = await from(mac, "Bens Mac", own([dentist, holiday], "m"));
  assert.notEqual(a.databaseId, b.databaseId);

  // Only one's own calendars, two different ones, with a writing token.
  await assert.rejects(async () => await mergeDeviceCalendars(anna.user, { ...mac, into: phone }), (e: { status?: number }) => e.status === 404);
  await assert.rejects(async () => await mergeDeviceCalendars(ben.user, { ...phone, into: phone }), (e: { status?: number }) => e.status === 409);
  await assert.rejects(async () => await mergeDeviceCalendars({ ...ben.user, apiScope: "read" }, { ...mac, into: phone }), (e: { status?: number }) => e.status === 403);
  assert.deepEqual(await mergeDeviceCalendars(ben.user, { ...mac, into: phone }), { ok: true, databaseId: a.databaseId, trashedDatabaseId: b.databaseId });
  await assert.rejects(async () => await mergeDeviceCalendars(ben.user, { ...mac, into: phone }), (e: { status?: number }) => e.status === 409);
  assert.ok((await one<Page>("SELECT * FROM pages WHERE id=?", b.databaseId))!.deleted_at);
  // Ben has another device calendar from a test above.
  const mine = async () => (await deviceCalendarLinks(ben.user)).filter((l) => l.deviceId === phone.deviceId || l.deviceId === mac.deviceId)
      // The databases sort upper and lower case differently.
      .sort((x, y) => Number(x.deviceId === phone.deviceId) - Number(y.deviceId === phone.deviceId));
  const state = async () => (await mine()).map((l) => [l.deviceName, l.databaseId, l.standby, l.count]);
  assert.deepEqual(await state(), [["Bens Mac", a.databaseId, true, 0], ["Bens iPhone", a.databaseId, false, 2]]);

  // The waiting device changes nothing, also with an older state.
  const idle = await from(mac, "Bens Mac", own([standup], "m"));
  assert.deepEqual([idle.databaseId, idle.created, idle.updated, idle.removed], [a.databaseId, 0, 0, 0]);
  const rows = await rowsOf(a.databaseId);
  assert.equal(rows.length, 2);
  // One colour for both.
  await setDeviceCalendarColor(ben.user, { ...mac, color: "#112233" });
  assert.deepEqual((await mine()).map((l) => l.customColor), ["#112233", "#112233"]);

  // The phone has not synced for more than a day: the Mac takes over and
  // finds the same records; what it no longer has goes.
  await run("UPDATE device_calendar_links SET last_sync_at=? WHERE device_id=?", Date.now() - 25 * 3600_000, phone.deviceId);
  const over = await from(mac, "Bens Mac", own([{ ...dentist, location: "Neue Praxis" }, standup], "m"));
  assert.deepEqual([over.created, over.updated, over.removed], [1, 1, 1]);
  const after = await rowsOf(a.databaseId);
  assert.equal(after.find((r) => r.title === "Zahnarzt")!.id, rows.find((r) => r.title === "Zahnarzt")!.id);
  assert.equal(after.find((r) => r.title === "Zahnarzt")!.location, "Neue Praxis");
  assert.deepEqual(await state(), [["Bens Mac", a.databaseId, false, 2], ["Bens iPhone", a.databaseId, true, 0]]);
  assert.equal((await from(phone, "Bens iPhone", own([holiday], "p"))).created, 0);

  // Disconnecting the one that brings them: the other goes on at once.
  await unlinkDeviceCalendar(ben.user, mac);
  assert.deepEqual(await state(), [["Bens iPhone", a.databaseId, false, 2]]);
  const row = (await rowsOf(a.databaseId))[0];
  await assert.rejects(async () => await command(ben.user, { action: "row.update", pageId: a.databaseId, rowId: row.id, version: await versionOf(row.id), cells: { title: "x" } }), (e: { status?: number }) => e.status === 409);
  const back = await from(phone, "Bens iPhone", own([dentist, standup], "p"));
  assert.deepEqual([back.created, back.removed], [0, 0]);
  await assert.rejects(async () => await from(mac, "Bens Mac", own([dentist], "m")), (e: { status?: number }) => e.status === 410);
});
