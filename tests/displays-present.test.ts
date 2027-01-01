// Presenting on a display (#1479) and live meeting notes in the room
// (#1478), docs/specs/displays.md §7 and §9: who may, what is refused, when
// it ends, that notes and transcripts never leave, and the shapes.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import * as Y from "yjs";
import { Temporal } from "@js-temporal/polyfill";
import type { Identity } from "../lib/types";
import type { AdminDisplays } from "../lib/displays/admin";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-present-"));
process.env.APP_URL = "http://localhost:3000";
process.env.FLOWPLAN_SECURITY_LOG = "off";
const { id, one, all, run } = await import("../lib/db");
const { createSession, cookieName, hash } = await import("../lib/auth");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { saveInstanceSettings } = await import("../lib/instance-settings");
const { displayAdminAction, adminDisplays } = await import("../lib/displays/admin");
const { forgetDisplayRenders } = await import("../lib/displays/state");
const { sweepDisplays } = await import("../lib/displays/store");
const { changeRooms } = await import("../lib/rooms/admin");
const { setRecordRoom } = await import("../lib/rooms/book");
const { MOVE_KEY } = await import("../lib/instance-read-only");
const { meetingHtml } = await import("../lib/meeting-schema");
const { WATCH_MS } = await import("../lib/displays/watch");
const { loginReturnPath } = await import("../lib/page-location");
const displayRoute = await import("../app/api/display/[...path]/handler");
const peopleRoute = await import("../app/api/displays/[[...path]]/handler");

const ORIGIN = "http://localhost:3000";
type Json = Record<string, any>;
const MIN = 60_000;
let address = 1;

/* ---------- Two sides ---------- */

type Call = { method?: string; body?: unknown; headers?: Record<string, string> };
async function ask(route: unknown, base: string, path: string, c: Call) {
  const method = c.method ?? (c.body !== undefined ? "POST" : "GET");
  const req = new Request(`${ORIGIN}${base}/${path}`, { method, headers: { "Accept-Language": "en", ...c.headers }, ...(c.body !== undefined ? { body: JSON.stringify(c.body) } : {}) });
  const res = await (route as Record<string, (r: Request, ctx: unknown) => Promise<Response>>)[method](req, { params: Promise.resolve({ path: path.split("?")[0].split("/") }) });
  const type = res.headers.get("content-type") ?? "";
  const bytes = type.startsWith("text/event-stream") ? Buffer.alloc(0) : Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, res, bytes, body: (type.includes("json") && bytes.length ? JSON.parse(bytes.toString()) : null) as Json };
}
const tv = async (d: { token?: string }, path: string, c: Call = {}) =>
  await ask(displayRoute, "/api/display", path, { ...c, headers: { "X-Forwarded-For": `198.51.100.${(address++ % 200) + 1}`, ...(d.token ? { Authorization: `Bearer ${d.token}` } : {}), ...c.headers } });
type Person = Identity & { cookie: string; token: string };
const own = async (who: { cookie?: string }, path: string, c: Call = {}) => await ask(peopleRoute, "/api/displays", path, { ...c, headers: { Origin: ORIGIN, ...(who.cookie ? { Cookie: who.cookie } : {}), ...c.headers } });

async function signIn(user: Identity): Promise<Person> {
  const { token } = await createSession(user.id, user.groups, undefined, {}, new Headers());
  return { ...user, token, cookie: `${cookieName}=${token}` };
}
async function account(name: string, isAdmin = false): Promise<Person> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return await signIn({ id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin, disabled: 0, created_at: "" } as Identity);
}
const act = async (user: Identity, body: Json) => (await displayAdminAction(user, null, body)) as AdminDisplays & Json;
const cmd = async (user: Identity, body: Json) => (await command(user, body as never)) as Json;

const anna = await account("Anna", true),
  ben = await account("Ben"),
  gus = await account("Gus"),
  olaf = await account("Olaf");
const wid = await createWorkspace(anna.id, "Office");
const elsewhere = await createWorkspace(olaf.id, "Elsewhere");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, gus.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);
const spaceId = (await bootstrap(anna, wid)).spaces[0].id;
await cmd(anna, { action: "workspace.modules", workspaceId: wid, turnOn: ["scheduling"] });
await saveInstanceSettings({ displays: true });

async function paired(present = true, roomId: string | null = null) {
  const pairing = (await tv({}, "pair", { body: { deviceId: randomUUID(), platform: "tvos", model: "Apple TV 4K", appVersion: "1.5.0", osVersion: "19.1", lang: "en" } })).body;
  const view = await act(anna, { action: "pair", code: pairing.code, name: `TV ${pairing.code}`, kind: "room", workspaceId: wid, roomId, zone: "Europe/Berlin" });
  const { token } = (await tv({}, "pair/poll", { body: { pairId: pairing.pairId, secret: pairing.secret } })).body;
  const d = { id: view.paired as string, token: token as string, name: `TV ${pairing.code}` };
  assert.equal((await tv(d, "state")).status, 200);
  if (present) await open(d, true);
  return d;
}
type Display = Awaited<ReturnType<typeof paired>>;
async function open(d: Display, present: boolean) {
  const shown = (await adminDisplays(anna)).displays.find((x) => x.id === d.id)!;
  await act(anna, { action: "save", id: d.id, name: shown.name, kind: shown.kind, roomId: shown.room?.id ?? null, appearance: shown.appearance, lang: shown.lang, zone: shown.zone, present });
}
async function page(who: Identity, title: string, html: string, extra: Json = {}) {
  const pageId = (await cmd(who, { action: "page.create", workspaceId: wid, spaceId, title, kind: "document", ...extra })).id as string;
  await run("UPDATE documents SET html=? WHERE page_id=?", html, pageId);
  return pageId;
}
const DECK =
  '<h1>Quarterly review</h1><p>Welcome</p><aside data-callout="note"><p>SECRET NOTE one</p></aside>' +
  '<h1>Numbers</h1><ul><li><p>12 new customers</p></li></ul><p></p>' +
  '<h1>Outlook</h1><p>More to come</p><aside data-callout="note"><p>SECRET NOTE three</p></aside>';
const start = async (who: Person, d: Display, pageId: string, extra: Json = {}) => await own(who, "present", { body: { displayId: d.id, pageId, ...extra } });
const present = async (d: Display) => (await tv(d, "state")).body.present as Json | null;
const texts = (value: unknown) => JSON.stringify(value);
after(() => forgetDisplayRenders());

/* ---------- Presenting: refusals first ---------- */

test("a display is closed for presenting until an administrator opens it", async () => {
  const d = await paired(false),
    deck = await page(ben, "Deck", DECK);
  assert.deepEqual((await own(ben, `present?page=${deck}`)).body, { displays: [] });
  assert.equal((await start(ben, d, deck)).status, 404);
  assert.equal((await adminDisplays(anna)).displays.find((x) => x.id === d.id)!.present, false);
  assert.equal(((await bootstrap(ben, wid)) as Json).instance.presentDisplays, undefined, "nothing offers it");
  await open(d, true);
  assert.equal(((await bootstrap(ben, wid)) as Json).instance.presentDisplays, true);
  assert.equal(((await bootstrap(gus, wid)) as Json).instance.presentDisplays, undefined);
  const { displays } = (await own(ben, `present?page=${deck}`)).body;
  assert.deepEqual(displays, [{ id: d.id, name: d.name, room: null, running: null }]);
  await act(anna, { action: "remove", id: d.id });
});

test("only signed in, only members, only online displays of the page's workspace", async () => {
  const d = await paired(),
    deck = await page(ben, "Deck", DECK);
  assert.equal((await own({}, `present?page=${deck}`)).status, 401);
  assert.equal((await start({} as Person, d, deck)).status, 401);
  // An API token or a display's token is no session, also beside a cookie.
  for (const token of ["fp_x", d.token]) assert.equal((await own(ben, "present", { body: { displayId: d.id, pageId: deck }, headers: { Authorization: `Bearer ${token}` } })).status, 401);
  assert.equal((await own(ben, "present", { body: { displayId: d.id, pageId: deck }, headers: { Origin: "https://evil.example" } })).status, 403);
  // A guest who may read the page; somebody of another workspace.
  await cmd(anna, { action: "grant.set", resourceId: deck, userId: gus.id, role: "viewer" });
  assert.deepEqual((await own(gus, `present?page=${deck}`)).body, { displays: [] });
  assert.equal((await start(gus, d, deck)).status, 404);
  assert.ok([403, 404].includes((await own(olaf, `present?page=${deck}`)).status));
  assert.equal((await start(olaf, d, deck)).status, 404);
  // A page the person may not read, and one of another workspace.
  const theirs = (await cmd(olaf, { action: "page.create", workspaceId: elsewhere, spaceId: (await bootstrap(olaf, elsewhere)).spaces[0].id, title: "Theirs", kind: "document" })).id;
  assert.ok([403, 404].includes((await start(ben, d, theirs)).status));
  await run("UPDATE displays SET last_seen_at=? WHERE id=?", Date.now() - 4 * MIN, d.id);
  assert.deepEqual((await own(ben, `present?page=${deck}`)).body, { displays: [] }, "offline");
  assert.equal((await start(ben, d, deck)).status, 409);
  assert.equal(await present(d), null);
  assert.equal((await start(ben, d, randomUUID())).status, 404);
});

test("protected pages, journals with a PIN and encrypted spaces are refused, also while they are presented", async () => {
  const d = await paired();
  const plain = await page(ben, "Plain", DECK);
  await run("UPDATE pages SET protected_at=? WHERE id=?", new Date().toISOString(), plain);
  assert.ok([409, 423].includes((await start(ben, d, plain)).status));
  await run("UPDATE pages SET protected_at=NULL WHERE id=?", plain);
  assert.equal((await start(ben, d, plain)).status, 200);
  const id1 = (await present(d))!.id;
  await run("UPDATE pages SET protected_at=? WHERE id=?", new Date().toISOString(), plain);
  assert.equal(await present(d), null);
  assert.equal((await tv(d, `present/${id1}/slides/0`)).status, 410);
  assert.equal((await own(ben, `present/${id1}/alive`, { body: {} })).status, 410);
  assert.equal(await one("SELECT 1 FROM display_presentations WHERE id=?", id1), undefined, "gone for good");

  const secret = (await cmd(anna, { action: "space.create", workspaceId: wid, name: "Secret" })).id as string;
  const hidden = (await cmd(anna, { action: "page.create", workspaceId: wid, spaceId: secret, title: "Hidden", kind: "document" })).id;
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", secret);
  assert.equal((await start(anna, d, hidden)).status, 409);
  const database = (await cmd(ben, { action: "page.create", workspaceId: wid, spaceId, title: "Table", kind: "database" })).id;
  assert.equal((await start(ben, d, database)).status, 409, "neither a document nor a whiteboard");
});

test("slides as the presentation mode cuts them, without speaker notes; the presenter's remote has them", async () => {
  const d = await paired(),
    deck = await page(ben, "Deck", DECK);
  const started = await start(ben, d, deck, { index: 1 });
  assert.equal(started.status, 200, texts(started.body));
  const p = await present(d);
  assert.deepEqual(p, { id: started.body.id, kind: "slides", title: "Deck", by: "Ben", count: 3, index: 1 });
  const slide = await tv(d, `present/${p!.id}/slides/1`);
  assert.deepEqual(slide.body, {
    index: 1,
    type: "slide",
    blocks: [
      { type: "heading", level: 1, spans: [{ text: "Numbers" }] },
      { type: "list", ordered: false, items: [{ spans: [{ text: "12 new customers" }], depth: 0 }] },
    ],
  });
  const etag = slide.headers.get("etag")!;
  assert.equal((await tv(d, `present/${p!.id}/slides/1`, { headers: { "If-None-Match": etag } })).status, 304);
  for (const i of [0, 1, 2]) assert.ok(!texts((await tv(d, `present/${p!.id}/slides/${i}`)).body).includes("SECRET"), "never speaker notes");
  assert.ok(!texts((await tv(d, "state")).body).includes("SECRET"));
  assert.equal((await tv(d, `present/${p!.id}/slides/3`)).status, 404);
  assert.equal((await tv(d, `present/${p!.id}/slides/x`)).status, 400);
  assert.equal((await tv(d, `present/${randomUUID()}/slides/0`)).status, 410);
  const mine = (await own(ben, `present/${p!.id}/slides/0`)).body;
  assert.match(texts(mine.notes), /SECRET NOTE one/);
  assert.ok(!texts(mine.blocks).includes("SECRET"));
  // Another display and another person know nothing of it.
  const other = await paired();
  assert.equal((await tv(other, `present/${p!.id}/slides/0`)).status, 410);
  for (const path of ["", "/slides/0", "/events"]) assert.equal((await own(anna, `present/${p!.id}${path}`)).status, 410);
  assert.equal((await own(anna, `present/${p!.id}`, { body: { index: 2 } })).status, 410);
  assert.equal((await own(anna, `present/${p!.id}`, { method: "DELETE" })).status, 410);
});

test("a first slide without a heading gets the page's title; an empty page is one slide", async () => {
  const d = await paired();
  await start(ben, d, await page(ben, "Loose", "<p>Just text</p><hr><p>Second</p>"));
  let p = (await present(d))!;
  assert.equal(p.count, 2);
  assert.deepEqual((await tv(d, `present/${p.id}/slides/0`)).body.blocks.map((b: Json) => b.type), ["heading", "paragraph"]);
  await start(ben, d, await page(ben, "Empty", "<p></p>"));
  p = (await present(d))!;
  assert.deepEqual([p.count, (await tv(d, `present/${p.id}/slides/0`)).body.blocks], [1, [{ type: "heading", level: 1, spans: [{ text: "Empty" }] }]]);
});

async function listen(res: Response) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let text = "";
  return {
    // Events up to the first one the test waits for.
    until: async (part: string) => {
      while (!text.includes(part)) {
        const { done, value } = await reader.read();
        if (done) return `${text}<end>`;
        text += decoder.decode(value);
      }
      return text;
    },
    end: async () => {
      for (;;) if ((await reader.read()).done) return true;
    },
    cancel: () => reader.cancel(),
  };
}
test("steps, pointer and zoom arrive as events; only a step is written; the display's remote moves too", async () => {
  const d = await paired(),
    deck = await page(ben, "Deck", DECK);
  const { id: pid } = (await start(ben, d, deck)).body;
  const screen = await listen((await tv(d, "events")).res),
    remote = await listen((await own(ben, `present/${pid}/events`)).res);
  const row = async () => await one<Json>("SELECT * FROM display_presentations WHERE id=?", pid);
  const before = await row();
  assert.deepEqual((await own(ben, `present/${pid}`, { body: { index: 0, pointer: { x: 0.25, y: 0.5 }, zoom: { x: 0.5, y: 0.5, scale: 2 } } })).body, { ok: true, index: 0 });
  assert.match(await screen.until("event: present"), new RegExp(`event: present\ndata: {"id":"${pid}","index":0,"pointer":{"x":0.25,"y":0.5},"zoom":{"x":0.5,"y":0.5,"scale":2}}`));
  assert.deepEqual(await row(), before, "a pointer writes nothing");
  assert.equal((await own(ben, `present/${pid}`, { body: { index: 2 } })).body.index, 2);
  assert.match(await screen.until('"index":2}'), /"index":2}/);
  assert.equal((await present(d))!.index, 2);
  // Beyond the end: the last one.
  assert.equal((await tv(d, `present/${pid}`, { body: { index: 9 } })).body.index, 2);
  assert.equal((await tv(d, `present/${pid}`, { body: { index: 1 } })).body.index, 1);
  await remote.until('"index":1}');
  assert.equal((await own(ben, `present/${pid}`)).body.index, 1);
  for (const body of [{}, { index: -1 }, { index: 0, pointer: { x: 2, y: 0 } }, { index: 0, zoom: { x: 0, y: 0, scale: 99 } }, { index: 1.5 }]) assert.equal((await own(ben, `present/${pid}`, { body })).status, 400, texts(body));
  assert.equal((await tv(d, `present/${pid}`, { body: { index: "2" } })).status, 400);
  assert.equal((await tv(d, `present/${randomUUID()}`, { body: { index: 0 } })).status, 410);
  // Stopping ends the remote's stream and tells the display.
  assert.equal((await own(ben, `present/${pid}`, { method: "DELETE" })).status, 200);
  await screen.until("event: state");
  assert.equal(await remote.end(), true);
  assert.equal(await present(d), null);
  await screen.cancel();
});

test("one presentation per display: somebody else is asked, and names the one they end", async () => {
  const d = await paired(),
    deck = await page(ben, "Deck", DECK),
    second = await page(anna, "Second", DECK);
  const first = (await start(ben, d, deck)).body.id;
  assert.deepEqual((await own(anna, `present?page=${second}`)).body.displays.find((x: Json) => x.id === d.id).running, { id: first, by: "Ben", mine: false });
  const refused = await start(anna, d, second);
  assert.deepEqual([refused.status, refused.body.code, refused.body.running], [409, "busy", { id: first, by: "Ben" }]);
  // Asked about one that is over by now: asked again.
  const newer = (await start(ben, d, deck)).body.id;
  assert.equal((await start(anna, d, second, { takeover: first })).status, 409);
  assert.equal((await start(anna, d, second, { takeover: newer })).status, 200);
  assert.equal((await present(d))!.by, "Anna");
  // Their remote hears why; nobody else does.
  const over = await own(ben, `present/${newer}/alive`, { body: {} });
  assert.deepEqual([over.status, over.body.code, over.body.reason], [410, "ended", "taken"]);
  const stranger = await own(anna, `present/${newer}/alive`, { body: {} });
  assert.deepEqual([stranger.status, stranger.body.reason], [410, undefined]);
  assert.equal((await all("SELECT 1 FROM display_presentations WHERE display_id=?", d.id)).length, 1);
  // Two at the same moment: one gets it.
  const free = await paired();
  const both = await Promise.all([start(anna, free, second), start(ben, free, deck)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
});

test("one presentation per person: one that runs already is asked about, and ends at once (#2099)", async () => {
  const cleo = await account("Cleo"),
    dora = await account("Dora");
  for (const who of [cleo, dora]) await run("INSERT INTO members VALUES(?,?,?)", wid, who.id, "editor");
  const first = await paired(),
    second = await paired(),
    deck = await page(cleo, "Deck", DECK);
  const phone = await signIn(cleo);
  // Nothing runs: no question.
  const a = await start(cleo, first, deck, { ends: [] });
  assert.equal(a.status, 200);
  const remote = await listen((await own(cleo, `present/${a.body.id}/events`)).res),
    screen = await listen((await tv(first, "events")).res);
  // From another device, on another display: asked, and nothing has changed.
  const asked = await start(phone, second, deck, { ends: [] });
  assert.deepEqual([asked.status, asked.body.code, asked.body.running], [409, "own_running", { id: a.body.id, display: first.name }]);
  assert.match(asked.body.error, new RegExp(first.name));
  assert.equal((await present(first))!.id, a.body.id);
  assert.equal(await present(second), null);
  // Confirmed: the first one ends at once, its display and its remote hear of it.
  const b = await start(phone, second, deck, { ends: [a.body.id] });
  assert.equal(b.status, 200);
  await screen.until("event: state");
  assert.equal(await remote.end(), true);
  assert.equal(await present(first), null);
  const over = await own(cleo, `present/${a.body.id}/alive`, { body: {} });
  assert.deepEqual([over.status, over.body.reason], [410, "restarted"], "ended, not an error");
  assert.equal((await present(second))!.id, b.body.id);
  await screen.cancel();
  // The same display from the first device again: asked as well.
  const again = await start(cleo, second, deck, { ends: [a.body.id] });
  assert.deepEqual([again.status, again.body.running], [409, { id: b.body.id, display: second.name }]);
  assert.equal((await start(cleo, second, deck, { ends: [b.body.id] })).status, 200);
  assert.equal((await all("SELECT 1 FROM display_presentations WHERE display_id=?", second.id)).length, 1);

  // A client that does not ask starts as before; what it left running is
  // asked about one after the other.
  const c = (await start(cleo, first, deck)).body.id as string;
  const running = (await all<{ id: string }>("SELECT id FROM display_presentations WHERE user_id=? ORDER BY started_at DESC,id", cleo.id)).map((r) => r.id);
  assert.equal(running.length, 2);
  assert.ok(running.includes(c));
  const ends: string[] = [];
  for (let i = 0; i < 2; i++) {
    const r = await start(phone, first, deck, { ends });
    assert.equal(r.status, 409);
    ends.push(r.body.running.id);
  }
  assert.deepEqual([...ends].sort(), [...running].sort());
  assert.equal((await start(phone, first, deck, { ends })).status, 200);
  assert.equal((await all("SELECT 1 FROM display_presentations WHERE user_id=?", cleo.id)).length, 1);

  // Somebody else's keeps its own question, and ends nothing of theirs elsewhere.
  const theirs = await start(dora, first, deck, { ends: [] });
  assert.deepEqual([theirs.status, theirs.body.code, theirs.body.running.by], [409, "busy", "Cleo"]);
  const mine = (await start(dora, second, deck, { ends: [] })).body.id;
  const other = await start(dora, first, deck, { takeover: theirs.body.running.id, ends: [] });
  assert.deepEqual([other.body.code, other.body.running.id], ["own_running", mine]);
  assert.equal((await start(dora, first, deck, { takeover: theirs.body.running.id, ends: [mine] })).status, 200);
  assert.equal(await present(second), null);
  assert.equal((await present(first))!.by, "Dora");
  // One that was not heard of for two minutes is over: no question.
  await run("UPDATE display_presentations SET seen_at=? WHERE user_id=?", Date.now() - 121_000, dora.id);
  const last = (await start(dora, second, deck, { ends: [] })).body.id;
  // Stopped on one device: the other one hears that it was she.
  assert.equal((await own(dora, `present/${last}`, { method: "DELETE" })).status, 200);
  assert.equal((await own(dora, `present/${last}/alive`, { body: {} })).body.reason, "stopped");
});

test("it ends with the session, the page, the membership, the switch, and after two minutes of silence", async () => {
  const d = await paired();
  const run1 = async (who: Person, deck: string) => {
    const started = await start(who, d, deck);
    assert.equal(started.status, 200, texts(started.body));
    assert.ok(await present(d));
    return started.body.id as string;
  };
  const deck = await page(anna, "Deck", DECK);
  // Signing out where it was started; another device of the person controls it until then.
  const laptop = await signIn(ben),
    phone = await signIn(ben);
  let pid = await run1(laptop, deck);
  assert.equal((await own(phone, `present/${pid}`, { body: { index: 1 } })).status, 200);
  await run("DELETE FROM sessions WHERE token=?", hash(phone.token));
  assert.ok(await present(d));
  await run("DELETE FROM sessions WHERE token=?", hash(laptop.token));
  assert.equal(await present(d), null);

  pid = await run1(ben, deck);
  await run("UPDATE sessions SET expires=? WHERE token=?", Date.now() - 1, hash(ben.token));
  assert.equal(await present(d), null);
  await run("UPDATE sessions SET expires=? WHERE token=?", Date.now() + 3_600_000, hash(ben.token));

  // The page is gone, or no longer theirs.
  pid = await run1(ben, deck);
  await run("UPDATE pages SET deleted_at=? WHERE id=?", new Date().toISOString(), deck);
  assert.equal(await present(d), null);
  assert.equal((await tv(d, `present/${pid}/slides/0`)).status, 410);
  await run("UPDATE pages SET deleted_at=NULL WHERE id=?", deck);

  pid = await run1(ben, deck);
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, ben.id);
  assert.equal(await present(d), null);
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");

  pid = await run1(ben, deck);
  await run("UPDATE users SET disabled=1 WHERE id=?", ben.id);
  assert.equal(await present(d), null);
  await run("UPDATE users SET disabled=0 WHERE id=?", ben.id);

  // A sign of life keeps it; two minutes without one end it.
  pid = await run1(ben, deck);
  await run("UPDATE display_presentations SET seen_at=? WHERE id=?", Date.now() - 119_000, pid);
  assert.equal((await own(ben, `present/${pid}/alive`, { body: {} })).body.display, d.name);
  assert.ok(await present(d));
  await run("UPDATE display_presentations SET seen_at=? WHERE id=?", Date.now() - 121_000, pid);
  assert.equal(await present(d), null);
  assert.equal((await own(ben, `present/${pid}/alive`, { body: {} })).status, 410, "it does not come back");
  await sweepDisplays();
  assert.equal(await one("SELECT 1 FROM display_presentations WHERE id=?", pid), undefined);

  pid = await run1(ben, deck);
  await open(d, false);
  assert.equal(await present(d), null);
  assert.equal(await one("SELECT 1 FROM display_presentations WHERE id=?", pid), undefined);
  await open(d, true);

  // While the instance moves nothing starts and nothing steps on.
  pid = await run1(ben, deck);
  await run("INSERT INTO instance_settings(key,value) VALUES(?,?)", MOVE_KEY, JSON.stringify({ readOnlyAt: Date.now() }));
  assert.equal((await start(ben, d, deck)).status, 423);
  assert.equal((await tv(d, `present/${pid}`, { body: { index: 1 } })).status, 423);
  await run("DELETE FROM instance_settings WHERE key=?", MOVE_KEY);
});

test("a whiteboard: a picture per frame in the presentation's order, hidden frames left out", async () => {
  const d = await paired();
  const board = (await cmd(ben, { action: "page.create", workspaceId: wid, spaceId, title: "Map", kind: "whiteboard" })).id as string;
  const frame = (fid: string, x: number, extra: Json = {}) => ({ id: fid, type: "frame", x, y: 0, w: 400, h: 300, text: fid, ...extra });
  const items = [
    frame("a", 0, { slide: 2, notes: "SECRET frame note" }),
    frame("b", 600, { slide: 1 }),
    frame("c", 1200, { presentHidden: true, slide: 3 }),
    { id: "n", type: "note", x: 50, y: 50, w: 100, h: 100, text: "Hello" },
  ];
  const doc = new Y.Doc();
  for (const item of items) doc.getMap("items").set(item.id, new Y.Map(Object.entries(item)));
  await run("INSERT INTO whiteboards(page_id,state,generation) VALUES(?,?,?) ON CONFLICT(page_id) DO UPDATE SET state=excluded.state", board, Y.encodeStateAsUpdate(doc), "g");
  const { id: pid } = (await start(ben, d, board)).body;
  const p = (await present(d))!;
  assert.deepEqual([p.kind, p.count, p.title], ["board", 2, "Map"]);
  const one1 = (await tv(d, `present/${pid}/slides/0`)).body,
    two = (await tv(d, `present/${pid}/slides/1`)).body;
  assert.deepEqual(Object.keys(two).sort(), ["height", "imageUrl", "index", "type", "width"]);
  assert.notEqual(one1.imageUrl, two.imageUrl);
  const picture = await tv(d, `${two.imageUrl.replace("/api/display/", "")}?w=480`);
  assert.deepEqual([picture.status, picture.headers.get("content-type")], [200, "image/png"]);
  // The presenter's remote has the same under its own address, and the notes.
  const mine = (await own(ben, `present/${pid}/slides/1`)).body;
  assert.match(mine.imageUrl, new RegExp(`^/api/displays/present/${pid}/media/`));
  assert.match(texts(mine.notes), /SECRET frame note/);
  assert.equal((await own(ben, `${mine.imageUrl.replace("/api/displays/", "")}?w=480`)).status, 200);
  assert.equal((await own(anna, `${mine.imageUrl.replace("/api/displays/", "")}?w=480`)).status, 410);
  await own(ben, `present/${pid}`, { method: "DELETE" });
  assert.equal((await tv(d, `${two.imageUrl.replace("/api/display/", "")}?w=480`)).status, 404, "no picture after the end");
});

test("the address of the remote survives a sign-in, and nothing else does", () => {
  const pid = randomUUID();
  assert.equal(loginReturnPath(`/remote/${pid}`), `/remote/${pid}`);
  for (const bad of [`/remote/${pid}/x`, `//remote/${pid}`, "/remote/../x"]) assert.equal(loginReturnPath(bad), "/");
});

/* ---------- Live notes ---------- */

const ZONE = "Europe/Berlin";
const localTime = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(ZONE).toPlainDateTime().toString({ smallestUnit: "minute" });
async function newRoom() {
  const name = `Room ${id().slice(0, 6)}`;
  return (await changeRooms(anna, { action: "create", room: { name, capacity: 8, equipment: [], timeZone: ZONE } })).rooms.find((r) => r.name === name)!.id;
}
async function meeting(roomId: string, room: Json, title = "Sprint planning") {
  const m = await cmd(ben, { action: "scheduling.create", workspaceId: wid, spaceId, title, start: localTime(Date.now() - 10 * MIN), timeZone: ZONE, duration: 60, room: { id: roomId, ...room } });
  return { id: m.id as string, page: (await one<{ page_id: string }>("SELECT page_id FROM sched_meetings WHERE id=?", m.id))!.page_id };
}
const MEETING = randomUUID();
const block = (summary: string, agenda: string, meetingId = MEETING) =>
  meetingHtml({ meetingId, title: "Block" })
    .replace('<div data-meeting-part="summary"><p></p></div>', `<div data-meeting-part="summary">${summary}</div>`)
    .replace('<div data-meeting-part="agenda"><p></p></div>', `<div data-meeting-part="agenda">${agenda}</div>`)
    .replace('<div data-meeting-part="transcript"></div>', '<div data-meeting-part="transcript"><p data-segment="1m0" data-start="0" data-end="4" data-speaker="Ben">SPOKEN WORDS</p></div>');
const taskHtml = (text: string, attrs = "") => `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" ${attrs}><p>${text}</p></li></ul>`;
const record = async (pageId: string, on: boolean, meetingId = MEETING) =>
  on
    ? await run("INSERT INTO meetings(id,workspace_id,page_id,status,sessions,audio,created_at,updated_at) VALUES(?,?,?,'recording',?,'[]',?,?)", meetingId, wid, pageId, JSON.stringify([{ n: 1, state: "recording", at: Date.now(), kind: "audio" }]), Date.now(), Date.now())
    : await run("DELETE FROM meetings WHERE id=?", meetingId);

test("no notes: without a room, a booking, or the organizer's yes – not even that there are some", async () => {
  const wall = await paired(false);
  const none = await tv(wall, "notes");
  assert.deepEqual([none.status, none.body.code], [404, "no_notes"]);
  const roomId = await newRoom(),
    d = await paired(false, roomId);
  assert.equal((await tv(d, "notes")).status, 404);
  const m = await meeting(roomId, { show: true });
  await run("UPDATE documents SET html=? WHERE page_id=?", `<h2>Agenda</h2><p>Hidden topic</p>`, m.page);
  assert.equal((await tv(d, "notes")).status, 404, "off by default");
  const state = (await tv(d, "state")).body;
  assert.equal(state.features.notes, false);
  // Only the organizer switches it on.
  await assert.rejects(() => cmd(anna, { action: "scheduling.update", meetingId: m.id, room: { id: roomId, notes: true } }), (e: { status?: number }) => e.status === 403);
  // A recording is announced all the same, and nothing with it.
  await record(m.page, true);
  const notice = await tv(d, "notes");
  assert.deepEqual({ ...notice.body, rev: "" }, { rev: "", title: "", agenda: [], tasks: [], decisions: [], transcribing: true, summary: [] });
  assert.equal((await tv(d, "state")).body.features.notes, true);
  await record(m.page, false);
  assert.equal((await tv(d, "notes")).status, 404);
});

test("the minutes page and its meeting block: agenda, tasks, decisions and summary, never the transcript or the guests", async () => {
  const roomId = await newRoom(),
    d = await paired(false, roomId);
  const m = await meeting(roomId, { show: true, notes: true });
  const other = randomUUID();
  await run(
    "UPDATE documents SET html=? WHERE page_id=?",
    `<p><a href="/#meeting/${m.id}">Open the meeting: Sprint planning</a></p><h2>Agenda</h2><ol><li><p>Budget</p></li></ol><h2>Participants</h2><ul><li><p>Mallory Invited</p></li></ul><h2>Notes</h2><p>We start on time</p><h2>Decisions</h2><ul><li><p>Launch on Monday</p></li><li><p></p></li></ul><h2>Action items</h2>${taskHtml("Send the offer", `data-due="2026-12-24" data-assignees='[{"id":"${ben.id}","name":"Ben"},{"id":"${other}","name":"Stranger"}]'`)}` +
      block(`<h3>Topics</h3><p>All is well</p><h3>Decisions</h3><ul><li><p>Hire two</p></li></ul>`, "<p>From the block</p>"),
    m.page,
  );
  const answer = await tv(d, "notes");
  assert.equal(answer.status, 200, texts(answer.body));
  const { rev, ...notes } = answer.body;
  assert.match(rev, /^[0-9a-f]{16}$/);
  assert.deepEqual(notes, {
    title: "Sprint planning",
    agenda: [
      { type: "heading", level: 2, spans: [{ text: "Agenda" }] },
      { type: "list", ordered: true, items: [{ spans: [{ text: "Budget" }], depth: 0 }] },
      { type: "heading", level: 2, spans: [{ text: "Notes" }] },
      { type: "paragraph", spans: [{ text: "We start on time" }] },
      { type: "paragraph", spans: [{ text: "From the block" }] },
    ],
    tasks: [{ text: "Send the offer", person: "Ben", due: "2026-12-24", done: false }],
    decisions: [{ text: "Launch on Monday" }, { text: "Hire two" }],
    transcribing: false,
    summary: [
      { type: "heading", level: 3, spans: [{ text: "Topics" }] },
      { type: "paragraph", spans: [{ text: "All is well" }] },
    ],
  });
  for (const secret of ["SPOKEN", "Mallory", "Stranger", ben.email]) assert.ok(!texts(answer.body).includes(secret), secret);
  assert.equal((await tv(d, "notes", { headers: { "If-None-Match": answer.headers.get("etag")! } })).status, 304);
  assert.equal((await tv(d, "state")).body.features.notes, true);
  await record(m.page, true);
  assert.equal((await tv(d, "notes")).body.transcribing, true);
  await run("UPDATE meetings SET status='transcribing',sessions=? WHERE id=?", JSON.stringify([{ n: 1, state: "uploaded", at: Date.now() }]), MEETING);
  assert.equal((await tv(d, "notes")).body.transcribing, false);
  await record(m.page, false);
  // The call of the meeting is recorded.
  await run("INSERT INTO call_recordings(id,call_id,workspace_id,context_kind,context_id,kind,status,requested_at) VALUES('r1','c1',?,'meeting',?,'av','recording',?)", wid, m.id, Date.now());
  assert.equal((await tv(d, "notes")).body.transcribing, true);
  await run("DELETE FROM call_recordings WHERE id='r1'");

  // The title stays private where the organizer does not show it.
  await cmd(ben, { action: "scheduling.update", meetingId: m.id, room: { id: roomId, show: false } });
  assert.equal((await tv(d, "notes")).body.title, "");
  // Protected, or the organizer lost the page or their account: nothing.
  await run("UPDATE pages SET protected_at=? WHERE id=?", new Date().toISOString(), m.page);
  assert.equal((await tv(d, "notes")).status, 404);
  await run("UPDATE pages SET protected_at=NULL WHERE id=?", m.page);
  await run("UPDATE users SET disabled=1 WHERE id=?", ben.id);
  assert.equal((await tv(d, "notes")).status, 404);
  await run("UPDATE users SET disabled=0 WHERE id=?", ben.id);
  assert.equal((await tv(d, "notes")).status, 200);
});

test("a calendar's record: only its meeting block, not the rest of its document", async () => {
  const roomId = await newRoom(),
    d = await paired(false, roomId);
  const pageId = (await cmd(ben, { action: "page.create", workspaceId: wid, spaceId, title: "Events", kind: "database" })).id as string;
  await run(
    "UPDATE databases SET fields=?,views=? WHERE page_id=?",
    JSON.stringify([{ id: "title", name: "Name", type: "title" }, { id: "from", name: "Start", type: "date" }, { id: "to", name: "End", type: "date" }]),
    JSON.stringify([{ id: "cal", name: "Calendar", type: "calendar", dateField: "from", endDateField: "to", calendar: { mode: "week", timeZone: ZONE } }]),
    pageId,
  );
  const rowId = randomUUID();
  const iso = (ms: number) => new Date(ms).toISOString();
  await cmd(ben, { action: "row.create", pageId, rowId, cells: { title: "Workshop", from: iso(Date.now() - 5 * MIN), to: iso(Date.now() + 40 * MIN) } });
  await setRecordRoom(ben, { pageId, rowId, viewId: "cal", timeZone: ZONE, room: { id: roomId, notes: true } });
  await run("INSERT INTO row_documents(row_id,state,generation,html) VALUES(?,?,'g',?) ON CONFLICT(row_id) DO UPDATE SET html=excluded.html", rowId, new Uint8Array(), "<p>Salary talk</p>");
  assert.equal((await tv(d, "notes")).status, 404, "nothing about a meeting in it");
  await run("UPDATE row_documents SET html=? WHERE row_id=?", `<p>Salary talk</p>${block("<p></p>", "<p>For everyone</p>", randomUUID())}`, rowId);
  const answer = await tv(d, "notes");
  assert.deepEqual(answer.body.agenda, [{ type: "paragraph", spans: [{ text: "For everyone" }] }]);
  assert.ok(!texts(answer.body).includes("Salary"));
  await run("UPDATE rows SET access='private' WHERE id=?", rowId);
  assert.equal((await tv(d, "notes")).status, 404, "a private record");
});

test("the stream says within seconds that the notes changed and that a recording runs", async (t) => {
  const roomId = await newRoom(),
    d = await paired(false, roomId);
  const m = await meeting(roomId, { notes: true });
  t.mock.timers.enable({ apis: ["setInterval"] });
  const screen = await listen((await tv(d, "events")).res);
  // Looks until the display hears of it: a look skips its turn while the
  // one before is still reading (PostgreSQL).
  const hears = async (part: string, write: () => Promise<unknown>) => {
    let heard = false;
    const text = screen.until(part).finally(() => (heard = true));
    while (!heard) {
      await write();
      t.mock.timers.tick(WATCH_MS);
      await new Promise((done) => setTimeout(done, 20));
    }
    return await text;
  };
  let line = 0;
  assert.match(await hears("event: notes", () => run("UPDATE documents SET html=? WHERE page_id=?", `<h2>Notes</h2><p>New line ${++line}</p>`, m.page)), /event: notes\ndata: {"rev":"[0-9a-f]{16}"}/);
  const before = (await tv(d, "notes")).body.rev;
  await record(m.page, true, randomUUID());
  const { rev, transcribing } = (await tv(d, "notes")).body;
  assert.ok(transcribing && rev !== before);
  await hears(rev, async () => {});
  await screen.cancel();
});
