// CalDAV reads only the records a request names (modules/calendar/caldav.ts):
// opening, saving or deleting one event, or fetching a list of them, does not
// read the whole database, and answers as if it had: rights, filters, dates
// and versions count as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Identity, Row, View } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-caldav-wanted-"));
process.env.APP_URL = "https://flowplan.test";
const { id, run, one } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { handleCalDav } = await import("../modules/calendar/caldav");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("owner"),
  anna = await account("anna");
const wid = await createWorkspace(owner.id, "Calendars");
const sid = (await bootstrap(owner, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, anna.id, "editor");
const act = async <Input extends { action: string }>(body: Input, who = owner): Promise<any> => await command(who, body);

const calendar = (viewId: string, extra: Partial<View> = {}): View => ({
  id: viewId, name: viewId, type: "calendar", dateField: "start", endDateField: "end",
  calendar: { mode: "month", timeZone: "Europe/Berlin" }, filters: [], sorts: [], ...extra,
});
async function makeDatabase(title: string, relationPage?: string) {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title })).id;
  await act({
    action: "database.update",
    pageId,
    version: (await database(pageId)).version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      { id: "start", name: "Start", type: "date" },
      { id: "end", name: "End", type: "date" },
      { id: "status", name: "Status", type: "select", options: ["Open", "Done"] },
      ...(relationPage ? [{ id: "client", name: "Client", type: "relation", relationPage }] : []),
    ],
    views: [
      calendar("all"),
      calendar("open", { filters: [{ field: "status", op: "eq", value: "Open" }] }),
      calendar("today", { filters: [{ field: "start", op: "in_relative", value: "today", timeZone: "Asia/Tokyo" }] }),
      calendar("status-text", { eventText: { title: ["status"] } }),
      ...(relationPage ? [calendar("text", { eventText: { title: ["status"], description: ["client"] } })] : []),
    ],
  });
  return pageId;
}
const record = async (pageId: string, cells: Row["cells"]) => {
  const rid = randomUUID();
  await run("INSERT INTO rows(id,page_id,cells,position,created_by,updated_by) VALUES(?,?,?,?,?,?)", rid, pageId, JSON.stringify(cells), Date.now(), owner.id, owner.id);
  return rid;
};
const clients = await makeDatabase("Clients");
const acme = await record(clients, { title: "ACME" });
const events = await makeDatabase("Events", clients);
const foreign = await record(clients, { title: "Elsewhere", start: "2026-10-06T08:00Z" });
// The rest of the calendar: a request for one event does not read these.
for (let i = 0; i < 40; i++) await record(events, { title: `Bystander ${i}`, start: "2026-10-05T08:00Z", status: "Open" });
const event = (cells: Row["cells"] = {}) =>
  record(events, { title: "Planning", start: "2026-10-06T08:00Z", end: "2026-10-06T09:00Z", status: "Open", client: [acme], ...cells });

async function davOf(viewId: string, who = owner) {
  const access = await act({ action: "calendar.caldav", pageId: events, viewId }, who);
  const path = new URL(access.calendar).pathname;
  const authorization = `Basic ${Buffer.from(`${access.username}:${access.password}`).toString("base64")}`;
  const dav = (method: string, sub = "", body = "", headers: Record<string, string> = {}) =>
    handleCalDav(new Request(`https://flowplan.test${path}${sub}`, { method, body: body || undefined, headers: { authorization, ...headers } }));
  const report = async (kind: string, hrefs: string[]) => {
    const response = await dav("REPORT", "", `<c:${kind} xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop>${hrefs.map((h) => `<d:href>${path}${h}</d:href>`).join("")}</c:${kind}>`);
    assert.equal(response.status, 207);
    const text = await response.text();
    return { text, ids: [...text.matchAll(/([^/<>]+)\.ics<\/d:href>/g)].map((m) => m[1]).sort() };
  };
  const multiget = (ids: string[]) => report("calendar-multiget", ids.map((rid) => `${rid}.ics`));
  const listing = async () => {
    const text = await (await dav("PROPFIND", "", "", { depth: "1" })).text();
    return {
      tag: /<cs:getctag>([^<]+)</.exec(text)![1],
      syncToken: /<d:sync-token>([^<]+)</.exec(text)![1],
      etags: new Map([...text.matchAll(/([^/<>]+)\.ics<\/d:href>.*?<d:getetag>([^<]+)</g)].map((m) => [m[1], m[2]])),
    };
  };
  return { path, dav, report, multiget, listing };
}
const ics = (title: string, start = "20261006T100000Z", end = "20261006T110000Z") =>
  `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nSUMMARY:${title}\r\nDTSTART:${start}\r\nDTEND:${end}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
const exists = async (rid: string) => !!(await one("SELECT 1 FROM rows WHERE id=?", rid));
const versionOf = async (rid: string) => (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rid))!.version;

test("a request that names events reads no other record", async (t) => {
  // (Event text with a relation reads the related databases besides: calendar-event-context.ts.)
  const plain = await davOf("all"), withText = await davOf("status-text");
  const rid = await event(), other = await event();
  const parse = t.mock.method(JSON, "parse");
  const bystanders = async (work: () => Promise<Response | { ids: string[] }>, expected: number | string[]) => {
    parse.mock.resetCalls();
    const answer = await work();
    assert.deepEqual("ids" in answer ? answer.ids : answer.status, expected);
    return parse.mock.calls.filter((c) => String(c.arguments[0]).includes("Bystander")).length;
  };
  for (const { dav, multiget } of [plain, withText]) {
    assert.equal(await bystanders(() => dav("GET", `${rid}.ics`), 200), 0, "GET");
    assert.equal(await bystanders(() => dav("HEAD", `${rid}.ics`), 200), 0, "HEAD");
    assert.equal(await bystanders(() => dav("PROPFIND", `${rid}.ics`), 207), 0, "PROPFIND");
    assert.equal(await bystanders(() => dav("GET", `${randomUUID()}.ics`), 404), 0, "GET of an unknown event");
    assert.equal(await bystanders(() => multiget([rid, other]), [rid, other].sort()), 0, "multiget");
    assert.equal(await bystanders(() => dav("PUT", `${rid}.ics`, ics("Moved")), 204), 0, "PUT");
    assert.equal(await bystanders(() => dav("PUT", `${randomUUID()}.ics`, ics("New"), { "if-none-match": "*" }), 201), 0, "PUT of a new event");
  }
});

test("multiget: none, twice, unknown, undated, another database, more than 500", async () => {
  const { dav, path, multiget, report, listing } = await davOf("all");
  const rid = await event(), undated = await event({ start: "" });
  assert.deepEqual((await multiget([])).ids, []);
  assert.deepEqual((await multiget([rid, rid, rid])).ids, [rid]);
  assert.deepEqual((await multiget([undated, foreign, randomUUID()])).ids, []);
  // Ids no record can have, and hrefs written differently.
  const odd = await dav("REPORT", "", `<c:calendar-multiget xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:href>${path}%00.ics</d:href><d:href>${path}a%00b.ics</d:href><d:href>${path}'%22%5C%F0%9F%98%80.ics</d:href><d:href>${path}</d:href><d:href>https://flowplan.test${path}${rid.replace("-", "%2D")}.ics</d:href></c:calendar-multiget>`);
  assert.equal(odd.status, 207);
  assert.deepEqual([...(await odd.text()).matchAll(/([^/<>]+)\.ics<\/d:href>/g)].map((m) => m[1]), [rid]);
  const many = await Promise.all(Array.from({ length: 510 }, (_, i) => event({ title: `Many ${i}` })));
  const asked = await multiget([...many, ...Array.from({ length: 600 }, () => randomUUID())]);
  assert.deepEqual(asked.ids, [...many].sort());
  // The same events, versions and texts as the whole calendar has.
  const { etags } = await listing();
  for (const one of many) assert.ok(asked.text.includes(`${one}.ics</d:href><d:propstat><d:prop><d:getetag>${etags.get(one)}</d:getetag>`));
  const whole = await report("calendar-query", []);
  assert.deepEqual(whole.ids, [...etags.keys()].sort());
  await run("DELETE FROM rows WHERE page_id=? AND cells LIKE '%Many %'", events);
});

test("an event the view filters out or somebody else's private record stays out of reach", async () => {
  const filtered = await event({ status: "Done" }), secret = await event({ title: "Secret" });
  await act({ action: "row.access", pageId: events, rowId: secret, access: "private", grants: [] });
  for (const [viewId, who, rid] of [["open", owner, filtered], ["all", anna, secret]] as const) {
    const { dav, multiget, listing } = await davOf(viewId, who);
    assert.equal((await listing()).etags.has(rid), false);
    assert.deepEqual((await multiget([rid])).ids, []);
    for (const method of ["GET", "HEAD", "PROPFIND", "DELETE"]) assert.equal((await dav(method, `${rid}.ics`)).status, 404, method);
    const before = await one("SELECT cells,version FROM rows WHERE id=?", rid);
    assert.equal((await dav("PUT", `${rid}.ics`, ics("Taken over"))).status, 412);
    assert.deepEqual(await one("SELECT cells,version FROM rows WHERE id=?", rid), before);
  }
  // A record of another database is no event of this calendar either.
  const { dav } = await davOf("all");
  assert.equal((await dav("GET", `${foreign}.ics`)).status, 404);
  assert.equal((await dav("DELETE", `${foreign}.ics`)).status, 404);
  assert.equal((await dav("PUT", `${foreign}.ics`, ics("Taken over"))).status, 412);
  assert.ok(await exists(foreign));
  // Read-only for others: shown, but not changed.
  const fixed = await event();
  await act({ action: "row.access", pageId: events, rowId: fixed, access: "readonly", grants: [] });
  const theirs = await davOf("all", anna);
  assert.equal((await theirs.dav("GET", `${fixed}.ics`)).status, 200);
  assert.equal((await theirs.dav("DELETE", `${fixed}.ics`)).status, 403);
  assert.ok(await exists(fixed));
});

test("a change made since the calendar app read the event is not overwritten", async () => {
  for (const viewId of ["all", "text"]) {
    const { dav } = await davOf(viewId);
    const rid = await event();
    const read = await dav("GET", `${rid}.ics`), etag = read.headers.get("etag")!;
    await act({ action: "row.update", pageId: events, rowId: rid, version: await versionOf(rid), cells: { title: "Changed by somebody" } });
    assert.equal((await dav("PUT", `${rid}.ics`, await read.text(), { "if-match": etag })).status, 412);
    assert.equal((await dav("PUT", `${rid}.ics`, ics("Mine"), { "if-match": (await dav("GET", `${rid}.ics`)).headers.get("etag")! })).status, 204);
    assert.equal((await dav("DELETE", `${rid}.ics`)).status, 204);
    assert.equal((await dav("GET", `${rid}.ics`)).status, 404);
  }
});

test("the answer to a save names the version the next read and the listing show", async () => {
  for (const viewId of ["all", "text"]) {
    const { dav, listing, multiget } = await davOf(viewId);
    const rid = await event(), created = randomUUID();
    for (const [target, status] of [[rid, 204], [created, 201]] as const) {
      const saved = await dav("PUT", `${target}.ics`, ics("Saved"));
      assert.equal(saved.status, status);
      const etag = saved.headers.get("etag")!;
      assert.equal((await dav("GET", `${target}.ics`)).headers.get("etag"), etag);
      assert.equal((await listing()).etags.get(target), etag);
      assert.ok((await multiget([target])).text.includes(`<d:getetag>${etag}</d:getetag>`));
    }
  }
});

test("the collection's tag follows a change of access, its two names agree", async () => {
  const { listing, dav } = await davOf("all", anna);
  const rid = await event();
  const before = await listing();
  assert.equal(before.tag, before.syncToken);
  assert.equal((await listing()).tag, before.tag);
  assert.ok((await (await dav("PROPFIND")).text()).includes(`<cs:getctag>${before.tag}<`));
  // No version changes, but the event is gone for her.
  const version = await versionOf(rid);
  await act({ action: "row.access", pageId: events, rowId: rid, access: "private", grants: [] });
  await run("UPDATE rows SET version=? WHERE id=?", version, rid);
  const after = await listing();
  assert.equal(after.etags.has(rid), false);
  assert.notEqual(after.tag, before.tag);
});

test("a filter on today turns over at midnight in its own zone, for one event as for the listing", async (t) => {
  const { dav, listing } = await davOf("today");
  const rid = await event({ start: "2026-11-10", end: "" });
  // 10 November in Tokyo lasts from 15:00 UTC on the 9th to 15:00 on the 10th.
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-09T14:59:59Z") });
  for (const [now, shown] of [["2026-11-09T14:59:59Z", false], ["2026-11-09T15:00:00Z", true], ["2026-11-10T14:59:59Z", true], ["2026-11-10T15:00:00Z", false]] as const) {
    t.mock.timers.setTime(Date.parse(now));
    assert.equal((await listing()).etags.has(rid), shown, now);
    assert.equal((await dav("GET", `${rid}.ics`)).status, shown ? 200 : 404, now);
  }
});
