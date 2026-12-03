// Properties in the title and description of calendar events (#844,
// lib/calendar-event-text.ts, lib/calendar-event-context.ts): the formatter,
// the subscription (lib/calendar-feed.ts), the CalDAV server (lib/caldav.ts)
// and the two-way sync (lib/calendar-sync.ts) against the local CalDAV mock –
// what goes out, what comes back without the generated parts, change
// detection, permissions, and nothing changed without a setting.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import type { Field, Identity } from "../lib/types";
import { CalDavMock } from "./caldav-server-mock";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-event-text-"));
process.env.APP_URL = "https://flowplan.test";
process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE = "true";
const { id, run, one } = await import("../lib/db");
const { command, database, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { calendarFeed } = await import("../lib/calendar-feed");
const { handleCalDav } = await import("../lib/caldav");
const { replaceRowDocument } = await import("../lib/row-documents");
const text = await import("../lib/calendar-event-text");
const { view: viewSchema } = await import("../lib/database-schema");
const sync = await import("../lib/calendar-sync");
sync.calendarSyncTesting({ sleep: async () => {} });

/* ---------- The formatter ---------- */

const f = (id: string, type: Field["type"], extra: Partial<Field> = {}): Field => ({ id, name: id[0].toUpperCase() + id.slice(1), type, ...extra }) as Field;

test("title styles: brackets, hash, suffix; values of all chosen properties in order", () => {
  assert.deepEqual(text.titleAffix("brackets", ["POST", "Review"]), { prefix: "[POST, Review] ", suffix: "" });
  assert.deepEqual(text.titleAffix(undefined, ["POST"]), { prefix: "[POST] ", suffix: "" });
  assert.deepEqual(text.titleAffix("hash", ["POST", "Review"]), { prefix: "#POST #Review ", suffix: "" });
  assert.deepEqual(text.titleAffix("suffix", ["POST", "ACME"]), { prefix: "", suffix: " (POST, ACME)" });
  assert.deepEqual(text.titleAffix("hash", []), text.NO_AFFIX);
  assert.equal(text.eventTitle("Deliverable", text.titleAffix("brackets", ["POST"])), "[POST] Deliverable");
  assert.equal(text.eventTitle("Deliverable", text.titleAffix("hash", ["POST"])), "#POST Deliverable");
  assert.equal(text.eventTitle("Deliverable", text.titleAffix("suffix", ["POST"])), "Deliverable (POST)");
});

test("length: the added values are cut with … at whole characters", () => {
  const long = Array.from({ length: 40 }, (_, i) => `Tag${i}😀`);
  for (const style of text.eventTextStyles) {
    const affix = text.titleAffix(style, long);
    const added = (affix.prefix + affix.suffix).trim();
    assert.ok(Array.from(added).length <= text.MAX_AFFIX + 3, style);
    assert.ok(added.includes("…"), style);
    assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(added), "no broken surrogate pair");
  }
  const line = text.descriptionLines([f("notes", "text")], () => ["x".repeat(1000)])[0];
  assert.equal(Array.from(line).length, text.MAX_LINE);
  assert.ok(line.endsWith("…"));
});

test("values: any property type as plain text, lists split, empty ones skipped", () => {
  const members = [{ id: "u1", name: "Anna" }, { id: "u2", name: "Bo" }];
  const related = { kunden: [{ id: "k1", cells: { title: "ACME" } }] };
  const ctx = { members, related, zone: "UTC", sprints: [{ id: "s1", name: "Sprint 4" }] };
  assert.deepEqual(text.eventValues(f("tags", "multiselect"), ["POST", "", "Review"], ctx), ["POST", "Review"]);
  assert.deepEqual(text.eventValues(f("status", "select"), "In Arbeit", ctx), ["In Arbeit"]);
  assert.deepEqual(text.eventValues(f("status", "select"), "  ", ctx), []);
  assert.deepEqual(text.eventValues(f("tags", "multiselect"), [], ctx), []);
  assert.deepEqual(text.eventValues(f("owner", "person"), ["u1", "u2", "gone"], ctx), ["Anna", "Bo"]);
  assert.deepEqual(text.eventValues(f("owner", "person"), "u2", ctx), ["Bo"]);
  // Related records by title; ones the reader cannot see are left out.
  assert.deepEqual(text.eventValues(f("client", "relation", { relationPage: "kunden" }), ["k1", "hidden"], ctx), ["ACME"]);
  assert.deepEqual(text.eventValues(f("client", "relation", { relationPage: "kunden" }), ["hidden"], ctx), []);
  assert.deepEqual(text.eventValues(f("done", "checkbox"), true, ctx), ["✓ Done"]);
  assert.deepEqual(text.eventValues(f("done", "checkbox"), false, ctx), []);
  assert.deepEqual(text.eventValues(f("budget", "number"), 1200, ctx).length, 1);
  assert.deepEqual(text.eventValues(f("due", "date"), "2026-10-06", ctx).length, 1);
  assert.notEqual(text.eventValues(f("due", "date"), "2026-10-06", ctx)[0], "");
  assert.deepEqual(text.eventValues(f("sprint", "sprint"), "s1", ctx), ["Sprint 4"]);
  assert.deepEqual(text.eventValues(f("steps", "checklist"), [{ text: "a", done: true }, { text: "b" }], ctx), ["1/2"]);
  assert.deepEqual(text.eventValues(f("notes", "text"), "Zeile 1\nZeile 2", ctx), ["Zeile 1 Zeile 2"]);
});

test("write-back: exactly the generated prefix or suffix goes, an edited title stays", () => {
  for (const [style, sent] of [
    ["brackets", "[POST, Review] Deliverable"],
    ["hash", "#POST #Review Deliverable"],
    ["suffix", "Deliverable (POST, Review)"],
  ] as const) {
    const affix = text.titleAffix(style, ["POST", "Review"]);
    assert.equal(text.eventTitle("Deliverable", affix), sent);
    // Unchanged, renamed in the calendar, and with the record's title empty.
    assert.equal(text.stripEventTitle(sent, affix), "Deliverable", style);
    assert.equal(text.stripEventTitle(sent.replace("Deliverable", "Final"), affix), "Final", style);
    assert.equal(text.stripEventTitle(text.eventTitle("", affix).trim(), affix), "", style);
    // The generated part removed or changed there: the whole title is the new one.
    assert.equal(text.stripEventTitle("Nur der Titel", affix), "Nur der Titel", style);
    assert.equal(text.stripEventTitle(sent.replace("Review", "Done"), affix), sent.replace("Review", "Done"), style);
  }
  assert.equal(text.stripEventTitle("[POST] x", text.NO_AFFIX), "[POST] x");
});

test("description: lines, then text, then link; the lines never come back", () => {
  const fields = [f("status", "select"), f("client", "text")];
  const lines = text.descriptionLines(fields, (field) => (field.id === "status" ? ["In Arbeit"] : []));
  assert.deepEqual(lines, ["Status: In Arbeit"]);
  assert.equal(text.linkDescription([], "", "https://x/#a"), "https://x/#a");
  assert.equal(text.linkDescription(lines, "Notiz", "https://x/#a"), "Status: In Arbeit\n\nNotiz\n\nhttps://x/#a");
  assert.equal(text.syncDescription(lines, "Notiz"), "Status: In Arbeit\n\nNotiz");
  assert.equal(text.syncDescription([], "Notiz"), "Notiz");
  // Exactly the generated lines.
  assert.equal(text.stripDescriptionLines("Status: In Arbeit\n\nNotiz\nmehr", lines, fields), "Notiz\nmehr");
  assert.equal(text.stripDescriptionLines("Status: In Arbeit", lines, fields), "");
  // Values changed meanwhile (or edited in the calendar): still the lines of the chosen properties.
  assert.equal(text.stripDescriptionLines("Status: Fertig\nClient: ACME\n\nNotiz", lines, fields), "Notiz");
  // A text that only starts like a line is kept.
  assert.equal(text.stripDescriptionLines("Status: wie besprochen\nweiter im Text", [], fields), "Status: wie besprochen\nweiter im Text");
  assert.equal(text.stripDescriptionLines("Notiz", lines, fields), "Notiz");
  assert.equal(text.documentText("<p>Eins &amp; zwei</p><p>drei</p>"), "Eins & zwei\ndrei");
});

test("the view setting is validated", () => {
  const base = { id: "v", name: "K", type: "calendar", filters: [], sorts: [] };
  assert.ok(viewSchema.safeParse({ ...base, eventText: { title: ["status"], style: "hash", description: ["client"], text: true } }).success);
  assert.ok(!viewSchema.safeParse({ ...base, eventText: { style: "emoji" } }).success);
  assert.ok(!viewSchema.safeParse({ ...base, eventText: { title: ["a", "a"] } }).success);
  assert.ok(!viewSchema.safeParse({ ...base, eventText: { title: Array.from({ length: 11 }, (_, i) => `f${i}`) } }).success);
  assert.equal(text.eventTextActive({ style: "hash" }), false);
  assert.equal(text.eventTextActive({ text: true }), true);
  assert.equal(text.eventTextActive(undefined), false);
});

/* ---------- The three ways out ---------- */

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("Owner"),
  viewer = await user("Viewer");
const wid = await createWorkspace(owner.id, "Events"),
  boot = await bootstrap(owner, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const act = async (body: Record<string, unknown>, who = owner): Promise<any> => await command(who, body);
const newDatabase = async (title: string) => (await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title })).id as string;

const clients = await newDatabase("Kunden");
const acme = (await act({ action: "row.create", pageId: clients, cells: { title: "ACME" } })).id as string;
const pageId = await newDatabase("Projekte");
const fields = [
  { id: "title", name: "Title", type: "text" },
  { id: "start", name: "Start", type: "date" },
  { id: "status", name: "Status", type: "select", options: ["POST", "In Arbeit"] },
  { id: "tags", name: "Tags", type: "multiselect", options: ["Review", "Urgent"] },
  { id: "client", name: "Kunde", type: "relation", relationPage: clients },
  { id: "lead", name: "Lead", type: "person" },
  { id: "secret", name: "Budget", type: "text", access: { read: "editors" } },
];
const calendarView = (eventText?: unknown) => ({
  id: "cal",
  name: "Kalender",
  type: "calendar",
  dateField: "start",
  calendar: { mode: "month", timeZone: "Europe/Berlin" },
  filters: [],
  sorts: [],
  ...(eventText ? { eventText } : {}),
});
async function setView(eventText?: unknown) {
  await act({ action: "database.update", pageId, version: (await database(pageId)).version, fields, views: [calendarView(eventText)] });
}
await setView();
const deliverable = (
  await act({
    action: "row.create",
    pageId,
    cells: { title: "Deliverable", start: "2026-10-06T08:00Z", status: "POST", tags: ["Review"], client: [acme], lead: owner.id, secret: "40k, intern" },
  })
).id as string;
await replaceRowDocument(deliverable, "<p>Erste Zeile</p><p>Zweite; mit Komma, ja</p>", owner.id);
const version = async (rid: string) => (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rid))!.version;
const cells = async (rid: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells);
const content = async (rid: string) => (await one<{ content: string }>("SELECT content FROM rows WHERE id=?", rid))!.content;
const link = (rid: string) => `https://flowplan.test/#page=${pageId}&row=${rid}`;
const unfold = (ics: string) => ics.replace(/\r\n /g, "");
// One event's lines (feed or CalDAV), without the time stamp.
const vevent = (ics: string, rid: string) => {
  const block = unfold(ics).split("BEGIN:VEVENT").find((b) => b.includes(rid))!;
  return block.split("END:VEVENT")[0].split("\r\n").filter((l) => l && !l.startsWith("DTSTAMP"));
};
const prop = (ics: string, rid: string, name: string) => vevent(ics, rid).find((l) => l.startsWith(`${name}:`))!.slice(name.length + 1);

const feedOf = async (who: Identity) => {
  const { url } = await act({ action: "calendar.feed", pageId, viewId: "cal" }, who);
  const token = /\/api\/calendar\/([^/]+)\.ics$/.exec(url)![1];
  return () => calendarFeed(token);
};
const ownerFeed = await feedOf(owner),
  viewerFeed = await feedOf(viewer);
const davOf = async (who: Identity) => {
  const access = await act({ action: "calendar.caldav", pageId, viewId: "cal" }, who);
  const auth = `Basic ${Buffer.from(`${access.username}:${access.password}`).toString("base64")}`;
  const path = new URL(access.calendar).pathname;
  const dav = (method: string, sub = "", body = "", headers: Record<string, string> = {}) =>
    handleCalDav(new Request(`https://flowplan.test${path}${sub}`, { method, body: body || undefined, headers: { authorization: auth, ...headers } }));
  return { dav, path };
};
const ownerDav = await davOf(owner),
  viewerDav = await davOf(viewer);
const getEvent = async (d = ownerDav, rid = deliverable) => {
  const response = await d.dav("GET", `${rid}.ics`);
  return { ics: await response.text(), etag: response.headers.get("etag")! };
};

test("default: no setting, events exactly as before (feed and CalDAV)", async () => {
  const feed = await ownerFeed();
  assert.deepEqual(vevent(feed, deliverable), [
    `UID:${deliverable}@flowplan.test`,
    "SUMMARY:Deliverable",
    `URL:${link(deliverable)}`,
    `DESCRIPTION:${link(deliverable)}`,
    "DTSTART:20261006T080000Z",
    "DTEND:20261006T090000Z",
  ]);
  const { ics, etag } = await getEvent();
  assert.deepEqual(vevent(ics, deliverable), [
    `UID:${deliverable}`,
    "SUMMARY:Deliverable",
    `URL:${link(deliverable)}`,
    `DESCRIPTION:${link(deliverable)}`,
    "DTSTART:20261006T080000Z",
    "DTEND:20261006T090000Z",
  ]);
  assert.equal(etag, `"${await version(deliverable)}-${deliverable.slice(0, 8)}"`);
  // A style alone, or properties that no longer exist, add nothing: byte for byte the same.
  const stamp = (s: string) => s.replace(/DTSTAMP:\d{8}T\d{6}Z/g, "DTSTAMP");
  for (const setting of [{ style: "hash" }, { title: ["gone"], description: ["title"] }]) {
    await setView(setting);
    assert.equal(stamp(await ownerFeed()), stamp(feed), JSON.stringify(setting));
    const again = await getEvent();
    assert.equal(stamp(again.ics), stamp(ics), JSON.stringify(setting));
    if (!("title" in setting)) assert.equal(again.etag, etag);
  }
  await setView();
});

test("subscription: properties in title and description, escaped, only what the subscriber may read", async () => {
  await setView({ title: ["status", "tags", "secret"], style: "brackets", description: ["client", "lead", "secret", "status"], text: true });
  const feed = await ownerFeed();
  assert.equal(prop(feed, deliverable, "SUMMARY"), "[POST\\, Review\\, 40k\\, intern] Deliverable");
  assert.equal(
    prop(feed, deliverable, "DESCRIPTION"),
    `Kunde: ACME\\nLead: Owner\\nBudget: 40k\\, intern\\nStatus: POST\\n\\nErste Zeile\\nZweite\\; mit Komma\\, ja\\n\\n${link(deliverable)}`,
  );
  assert.ok(feed.split("\r\n").every((line) => Buffer.byteLength(line) <= 75), "folded");
  // The viewer may not read "Budget": not in their feed, in neither place.
  const theirs = await viewerFeed();
  assert.equal(prop(theirs, deliverable, "SUMMARY"), "[POST\\, Review] Deliverable");
  assert.equal(prop(theirs, deliverable, "DESCRIPTION"), `Kunde: ACME\\nLead: Owner\\nStatus: POST\\n\\nErste Zeile\\nZweite\\; mit Komma\\, ja\\n\\n${link(deliverable)}`);
  assert.ok(!unfold(theirs).includes("40k"));
  // Hash and suffix styles; empty values are skipped.
  await setView({ title: ["status", "tags"], style: "hash" });
  assert.equal(prop(await ownerFeed(), deliverable, "SUMMARY"), "#POST #Review Deliverable");
  await setView({ title: ["tags", "status"], style: "suffix", description: ["tags"] });
  const plain = (await act({ action: "row.create", pageId, cells: { title: "Ohne Tags", start: "2026-10-07" } })).id as string;
  const suffixed = await ownerFeed();
  assert.equal(prop(suffixed, deliverable, "SUMMARY"), "Deliverable (Review\\, POST)");
  assert.equal(prop(suffixed, plain, "SUMMARY"), "Ohne Tags");
  assert.equal(prop(suffixed, plain, "DESCRIPTION"), link(plain));
  // The record's text is shortened.
  await setView({ text: true });
  await replaceRowDocument(plain, `<p>${"lang ".repeat(800)}</p>`, owner.id);
  const [shortened, rest] = prop(await ownerFeed(), plain, "DESCRIPTION").split("\\n\\n");
  assert.ok(shortened.startsWith("lang lang"));
  assert.ok(Array.from(shortened).length <= text.MAX_TEXT && Array.from(shortened).length > text.MAX_TEXT - 5);
  assert.ok(shortened.endsWith("…"));
  assert.equal(rest, link(plain));
  await run("DELETE FROM rows WHERE id=?", plain);
  await setView();
});

test("CalDAV: GET and REPORT carry the text, the ETag follows it, PUT strips the prefix", async () => {
  await setView({ title: ["status", "tags"], description: ["client", "secret"] });
  const { ics, etag } = await getEvent();
  assert.equal(prop(ics, deliverable, "SUMMARY"), "[POST\\, Review] Deliverable");
  assert.equal(prop(ics, deliverable, "DESCRIPTION"), `Kunde: ACME\\nBudget: 40k\\, intern\\n\\n${link(deliverable)}`);
  const report = await (await ownerDav.dav("REPORT", "", `<c:calendar-multiget xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:href>${ownerDav.path}${deliverable}.ics</d:href></c:calendar-multiget>`)).text();
  assert.match(report, /SUMMARY:\[POST\\, Review\] Deliverable/);
  assert.ok(report.includes(`<d:getetag>${etag}</d:getetag>`));
  // Not for the viewer.
  const theirs = await getEvent(viewerDav);
  assert.equal(prop(theirs.ics, deliverable, "DESCRIPTION"), `Kunde: ACME\\n\\n${link(deliverable)}`);
  assert.notEqual(theirs.etag, etag);

  // Renaming the related record does not change the record's version, but the event: a new ETag.
  const before = await version(deliverable);
  await act({ action: "row.update", pageId: clients, rowId: acme, version: await version(acme), cells: { title: "ACME GmbH" } });
  const renamed = await getEvent();
  assert.equal(await version(deliverable), before);
  assert.notEqual(renamed.etag, etag);
  assert.match(renamed.ics, /Kunde: ACME GmbH/);
  // The old ETag is refused (the client reads the new text first).
  assert.equal((await ownerDav.dav("PUT", `${deliverable}.ics`, ics, { "if-match": etag })).status, 412);
  // A changed setting changes it too.
  await setView({ title: ["status"], description: ["client", "secret"] });
  const narrower = await getEvent();
  assert.notEqual(narrower.etag, renamed.etag);
  assert.equal(prop(narrower.ics, deliverable, "SUMMARY"), "[POST] Deliverable");

  // Unchanged title: the record keeps its title; the description never comes back.
  let put = await ownerDav.dav("PUT", `${deliverable}.ics`, narrower.ics, { "if-match": narrower.etag });
  assert.equal(put.status, 204);
  assert.equal((await cells(deliverable)).title, "Deliverable");
  assert.equal(put.headers.get("etag"), (await getEvent()).etag);
  // Renamed in the calendar app, the prefix kept: only the new name.
  let current = await getEvent();
  put = await ownerDav.dav("PUT", `${deliverable}.ics`, current.ics.replace("SUMMARY:[POST] Deliverable", "SUMMARY:[POST] Deliverable v2"), { "if-match": current.etag });
  assert.equal(put.status, 204);
  assert.equal((await cells(deliverable)).title, "Deliverable v2");
  assert.match(await content(deliverable), /Erste Zeile/);
  assert.ok(!(await content(deliverable)).includes("Kunde:"));
  // Suffix style.
  await setView({ title: ["status"], style: "suffix" });
  current = await getEvent();
  assert.equal(prop(current.ics, deliverable, "SUMMARY"), "Deliverable v2 (POST)");
  put = await ownerDav.dav("PUT", `${deliverable}.ics`, current.ics.replace("SUMMARY:Deliverable v2 (POST)", "SUMMARY:Deliverable v3 (POST)"), { "if-match": current.etag });
  assert.equal(put.status, 204);
  assert.equal((await cells(deliverable)).title, "Deliverable v3");
  // The generated part removed there: the whole title is the new one.
  current = await getEvent();
  put = await ownerDav.dav("PUT", `${deliverable}.ics`, current.ics.replace("SUMMARY:Deliverable v3 (POST)", "SUMMARY:Deliverable"), { "if-match": current.etag });
  assert.equal(put.status, 204);
  assert.equal((await cells(deliverable)).title, "Deliverable");
  // A changed property is a new version as well.
  const seen = (await getEvent()).etag;
  await act({ action: "row.update", pageId, rowId: deliverable, version: await version(deliverable), cells: { status: "In Arbeit" } });
  const moved = await getEvent();
  assert.notEqual(moved.etag, seen);
  assert.equal(prop(moved.ics, deliverable, "SUMMARY"), "Deliverable (In Arbeit)");
  await act({ action: "row.update", pageId, rowId: deliverable, version: await version(deliverable), cells: { status: "POST" } });
  await act({ action: "row.update", pageId: clients, rowId: acme, version: await version(acme), cells: { title: "ACME" } });
  await setView();
});

/* ---------- Two-way sync ---------- */

const username = `anna${randomBytes(3).toString("hex")}`;
const password = randomBytes(18).toString("base64url");
const mock = new CalDavMock(username, password);
await mock.start();
after(async () => await mock.stop());
const soon = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const compact = (date: string) => date.replace(/-/g, "");

test("sync: the event carries the properties, changes go out, edits come back without them", async () => {
  const connection = await sync.connectCalDav(owner, { url: mock.origin, username, password });
  const day = soon(3);
  await setView({ title: ["status", "tags"], style: "brackets", description: ["status", "client"] });
  const task = (await act({ action: "row.create", pageId, cells: { title: "Shooting", start: `${day}T08:00Z`, status: "POST", tags: ["Review"], client: [acme] } })).id as string;
  await replaceRowDocument(task, "<p>Kamera mitnehmen</p>", owner.id);
  const mapping = (await act({ action: "calendarSync.map", connectionId: connection.id, pageId, viewId: "cal", calendarId: mock.calendarUrl("work"), calendarName: "Arbeit" })).id;
  let result = await sync.syncCalendarMapping(mapping);
  assert.ok(result.pushed >= 1);
  const item = (await one<{ event_id: string }>("SELECT event_id FROM calendar_sync_items WHERE row_id=?", task))!;
  const file = item.event_id.split("/").pop()!;
  const pushed = unfold(mock.event("work", file)!.ics);
  assert.match(pushed, /SUMMARY:\[POST\\, Review\] Shooting\r\n/);
  assert.ok(pushed.includes(`DESCRIPTION:Status: POST\\nKunde: ACME\\n\\nKamera mitnehmen\\n\\n— Flowplan: ${link(task)}`));
  // Quiet when nothing changed.
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.updated, result.pushed, result.conflicts], [0, 0, 0]);

  // A changed property changes the event.
  await act({ action: "row.update", pageId, rowId: task, version: await version(task), cells: { status: "In Arbeit" } });
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 1);
  assert.match(unfold(mock.event("work", file)!.ics), /SUMMARY:\[In Arbeit\\, Review\] Shooting\r\n/);
  // So does a renamed related record (only in the generated text).
  await act({ action: "row.update", pageId: clients, rowId: acme, version: await version(acme), cells: { title: "ACME GmbH" } });
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 2, "this record and the other one of ACME");
  assert.match(unfold(mock.event("work", file)!.ics), /Kunde: ACME GmbH/);

  // Renamed in the calendar, the description's text edited and its lines too:
  // the record gets the name and the text, never the generated parts.
  const there = mock.event("work", file)!.ics;
  mock.putEvent(
    "work",
    file,
    unfold(there)
      .replace("SUMMARY:[In Arbeit\\, Review] Shooting", "SUMMARY:[In Arbeit\\, Review] Shooting Tag 2")
      .replace(/DESCRIPTION:[^\r\n]*/, `DESCRIPTION:Status: Fertig\\nKunde: ACME GmbH\\n\\nKamera und Licht\\n\\n— Flowplan: ${link(task)}`),
  );
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.updated, 1);
  const after = await cells(task);
  assert.deepEqual([after.title, after.status], ["Shooting Tag 2", "In Arbeit"]);
  assert.equal(await content(task), "<p>Kamera und Licht</p>");
  // The calendar gets the generated lines back (the record's status wins there).
  assert.match(unfold(mock.event("work", file)!.ics), /DESCRIPTION:Status: In Arbeit\\nKunde: ACME GmbH\\n\\nKamera und Licht/);
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.updated, result.pushed], [0, 0]);

  // Only the generated lines edited there: the document stays as it is.
  const documentBefore = await content(task);
  const now = mock.event("work", file)!.ics;
  mock.putEvent("work", file, unfold(now).replace("Status: In Arbeit", "Status: Abgesagt"));
  await sync.syncCalendarMapping(mapping);
  assert.equal(await content(task), documentBefore);
  assert.equal((await cells(task)).title, "Shooting Tag 2");

  // The prefix removed in the calendar: the whole title is the new one.
  mock.putEvent("work", file, unfold(mock.event("work", file)!.ics).replace(/SUMMARY:[^\r\n]*/, "SUMMARY:Nur Titel"));
  await sync.syncCalendarMapping(mapping);
  assert.equal((await cells(task)).title, "Nur Titel");
  assert.match(unfold(mock.event("work", file)!.ics), /SUMMARY:\[In Arbeit\\, Review\] Nur Titel\r\n/);

  // Without a setting the sync sends what it always did.
  await setView();
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 2);
  const plain = unfold(mock.event("work", file)!.ics);
  assert.match(plain, /SUMMARY:Nur Titel\r\n/);
  assert.ok(plain.includes(`DESCRIPTION:Kamera und Licht\\n\\n— Flowplan: ${link(task)}`));
  await act({ action: "row.update", pageId: clients, rowId: acme, version: await version(acme), cells: { title: "ACME" } });
});

test("sync: a property the connecting person may not read never goes out", async () => {
  // The viewer cannot sync (read-only) – so a database the editor sees with a hidden property.
  const editor = await user("Editor");
  await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
  await act({
    action: "database.update",
    pageId,
    version: (await database(pageId)).version,
    fields: fields.map((field) => (field.id === "secret" ? { ...field, access: { read: "owners" } } : field)),
    views: [calendarView({ title: ["secret", "status"], description: ["secret", "status"] })],
  });
  const local = sync.localContent(
    { id: deliverable, cells: { title: "X", start: "2026-10-06", status: "POST", secret: "geheim" }, content: "" } as never,
    (await database(pageId)).fields,
    (await database(pageId)).views[0],
    "UTC",
    await (await import("../lib/calendar-event-context")).eventDecor(
      { ...editor, groups: [], isAdmin: false },
      (await one("SELECT * FROM pages WHERE id=?", pageId)) as never,
      (await database(pageId)).fields,
      (await database(pageId)).views[0],
      "UTC",
    ),
  )!;
  assert.equal(local.title, "[POST] X");
  assert.equal(local.description, "Status: POST");
  await setView();
});
