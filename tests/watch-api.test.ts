// The Apple Watch API (#1471, docs/specs/watch.md): the watch token is issued
// only by the phone app (its session or device token), reaches only the
// watch routes and nothing else, ends with its session, revocation or a
// sign-out of its own; the snapshot holds only what the person may see
// (encrypted spaces without titles, their chat left out) with an ETag; the
// actions are idempotent by client id, act with the person's rights only,
// and quick.set changes only pinned fields within their limits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { jsonMembers, type JsonMembers, type JsonValue } from "../modules/shared/json-value";
import type { Field, Identity, Row } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-watch-"));
process.env.APP_URL = "http://localhost:3000";
delete process.env.WHISPER_URL;
const { id, one, all, run } = await import("../modules/platform/db");
const { hash } = await import("../modules/auth/auth");
const { command, bootstrap, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { htmlState } = await import("../modules/document-model/document-server");
const { registerMobileDevice } = await import("../modules/mobile/mobile-devices");
const { createApiToken, identityFromApiToken } = await import("../modules/auth/api-tokens");
const { identityFromRequest } = await import("../modules/auth/auth");
const { widgetUser } = await import("../modules/mobile/mobile-widgets");
const { idempotencyPrincipal } = await import("../modules/platform/idempotency");
const { watchCaller } = await import("../modules/mobile/watch-tokens");
const { postponeDay, parseTaskId, watchAudioDir, watchAudioPath, removeWatchAudioOf, MAX_WAITING_AUDIO } = await import("../modules/mobile/watch-actions");
const { sweepWatch } = await import("../modules/mobile/watch-snapshot");
const { unregisterByDeviceToken } = await import("../modules/mobile/mobile-devices");
const { journalQuestion } = await import("../modules/mobile/watch-snapshot");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { USER_REFERENCES } = await import("../modules/auth/account-merge");
const route = await import("../app/api/watch/[action]/handler");

const ORIGIN = "http://localhost:3000";
const TODAY = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
})();
const shiftDay = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// A person with a browser-like session (the phone app's web view).
async function account(name: string) {
  const uid = id(),
    cookie = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  await run("INSERT INTO sessions(token,user_id,groups_json,expires,app) VALUES(?,?,?,?,1)", hash(cookie), uid, "[]", Date.now() + 3600_000);
  const user: Identity = { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
  return { user, cookie, session: hash(cookie) };
}
type Acc = Awaited<ReturnType<typeof account>>;

const actionResult = z.looseObject({
  ok: z.boolean(),
  status: z.number().optional(),
  replayed: z.boolean().optional(),
  due: z.string().optional(),
  pageId: z.string().optional(),
  rowId: z.string().optional(),
  dayId: z.string().optional(),
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
  focus: z.looseObject({ phase: z.string() }).optional(),
});
const actionsAnswer = z.object({ results: z.array(actionResult) });
const issuedToken = z.object({ id: z.string(), token: z.string(), scopes: z.array(z.string()), approvals: z.boolean() });
const deviceList = z.object({ watches: z.array(z.object({ id: z.string(), name: z.string() })) });
const savedPin = z.object({ pin: z.object({ id: z.string() }) });
const removal = z.object({ ok: z.boolean(), removed: z.boolean().optional() });
const snapshotAnswer = z.object({
  version: z.number(),
  today: z.string(),
  tasks: z.object({ overdue: z.number(), dueToday: z.number(), items: z.array(z.object({ id: z.string(), title: z.string(), group: z.string() })) }),
  timer: z.looseObject({}).nullable(),
  focus: z.object({ phase: z.string() }),
  approvals: z.array(z.looseObject({})),
  quick: z.array(z.object({ pinId: z.string(), rowId: z.string(), fieldId: z.string(), kind: z.string(), value: z.union([z.string(), z.number(), z.boolean(), z.null()]), options: z.array(z.string()).optional(), canEdit: z.boolean() })),
  habits: z.array(z.object({ pageId: z.string(), done: z.number(), items: z.array(z.object({ fieldId: z.string(), done: z.boolean() })) })),
  chat: z.object({ unread: z.number(), conversations: z.array(z.object({ id: z.string(), canReply: z.boolean(), messages: z.array(z.object({ text: z.string(), mine: z.boolean() })) })) }),
  journal: z.object({ id: z.string(), mood: z.number().nullable(), moodTracker: z.string().nullable(), question: z.object({ id: z.string(), text: z.string() }) }).nullable(),
});

type Call = { method?: "GET" | "POST" | "DELETE"; auth?: string; cookie?: string; origin?: string | null; body?: JsonValue; query?: string; headers?: Record<string, string> };
async function call(action: string, c: Call = {}) {
  const method = c.method || "GET";
  const headers = new Headers({ "Content-Type": "application/json", "Accept-Language": "en", ...c.headers });
  if (c.auth) headers.set("Authorization", c.auth);
  if (c.cookie) headers.set("Cookie", `flowplan_session=${c.cookie}`);
  if (c.origin !== null && method !== "GET") headers.set("Origin", c.origin ?? ORIGIN);
  const req = new Request(`${ORIGIN}/api/watch/${action}${c.query ? `?${c.query}` : ""}`, {
    method,
    headers,
    ...(c.body !== undefined && { body: JSON.stringify(c.body) }),
  });
  const res = await route[method](req, { params: Promise.resolve({ action }) });
  const text = await res.text();
  const body: JsonValue = text ? JSON.parse(text) : null;
  return { status: res.status, headers: res.headers, body };
}
const watchIdOf = () => randomUUID();
async function issue(acc: Acc, extra: JsonMembers = {}) {
  const r = await call("token", { method: "POST", cookie: acc.cookie, body: { watchId: watchIdOf(), name: `${acc.user.name}'s Watch`, model: "Apple Watch Series 11", ...extra } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return issuedToken.parse(r.body);
}
const bearer = (token: string) => `Bearer ${token}`;
const actions = async (auth: string, list: JsonMembers[], extra: JsonMembers = {}) =>
  await call("actions", { method: "POST", auth, body: { today: TODAY, zone: "UTC", actions: list, ...extra } });
const outcomes = async (auth: string, list: JsonMembers[]) => actionsAnswer.parse((await actions(auth, list)).body).results;
const snapshot = async (auth: string, headers: Record<string, string> = {}) => await call("snapshot", { auth, query: `today=${TODAY}&zone=UTC`, headers });
const shownOn = async (auth: string) => snapshotAnswer.parse((await snapshot(auth)).body);

async function makeDatabase(user: Identity, wid: string, sid: string, title: string, fields: Field[]) {
  const pageId = createdResult(await command(user, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title })).id;
  const current = await database(pageId);
  await command(user, { action: "database.update", pageId, version: current.version, fields, views: current.views });
  return pageId;
}
const addRow = async (user: Identity, pageId: string, cells: JsonMembers) => createdResult(await command(user, { action: "row.create", pageId, cells })).id;
async function writeDocument(user: Identity, wid: string, pageId: string, html: string) {
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
  await command(user, { action: "document.sync", workspaceId: wid, pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
}
const taskItem = (text: string, due: string) => `<li data-type="taskItem" data-checked="false" data-due="${due}"><p>${text}</p></li>`;

// ---- Setup: Anna (owner), Ben (viewer), Cleo (stranger) ----

const anna = await account("Anna"),
  ben = await account("Ben"),
  cleo = await account("Cleo");
const wid = await createWorkspace(anna.user.id, "Watch");
const sid = (await bootstrap(anna.user, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.user.id, "viewer");
const docId = createdResult(await command(anna.user, { action: "page.create", workspaceId: wid, spaceId: sid, title: "Sprint", kind: "document" })).id;
await writeDocument(anna.user, wid, docId, `<ul data-type="taskList">${taskItem("Write the offer", TODAY)}${taskItem("Old invoice", shiftDay(TODAY, -2))}${taskItem("Plan next week", shiftDay(TODAY, 3))}</ul>`);
// A database for quick actions.
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "water", name: "Water", type: "number" },
  { id: "done", name: "Done", type: "checkbox" },
  { id: "state", name: "State", type: "select", options: ["Todo", "Doing", "Done"] },
  { id: "note", name: "Note", type: "text" },
  { id: "day", name: "Day", type: "date" },
];
const healthId = await makeDatabase(anna.user, wid, sid, "Health", fields);
const todayRow = await addRow(anna.user, healthId, { title: "Today", water: 2, done: false, state: "Todo" });
const otherRow = await addRow(anna.user, healthId, { title: "Other", water: 0 });

const annaWatch = await issue(anna);
const annaAuth = bearer(annaWatch.token);

test("the migration's tables refer to accounts and are in USER_REFERENCES", async () => {
  for (const table of ["watch_tokens", "watch_pins", "watch_action_log", "watch_audio"]) {
    assert.ok(await one(`SELECT 1 FROM ${table} WHERE 1=0 UNION SELECT 1`), table);
    assert.ok(USER_REFERENCES[`${table}.user_id`], `${table}.user_id`);
  }
});

test("issuing: from the phone app's session (with its origin) or its device token; never an API token or a watch token", async () => {
  assert.ok(annaWatch.token.startsWith("fpw_"));
  assert.ok(annaWatch.scopes.includes("tasks.write") && annaWatch.scopes.includes("quick"));
  assert.ok(!annaWatch.scopes.some((s) => /admin|settings|pages|export/.test(s)));
  // Only a hash is stored.
  assert.equal(await one("SELECT 1 FROM watch_tokens WHERE token_hash=?", annaWatch.token), undefined);
  // Without the web view's origin: refused (a forged request from another site).
  assert.equal((await call("token", { method: "POST", cookie: anna.cookie, origin: "https://evil.example", body: { watchId: watchIdOf() } })).status, 403);
  assert.equal((await call("token", { method: "POST", body: { watchId: watchIdOf() } })).status, 401);
  // A personal API token never issues watch tokens.
  const api = await createApiToken(anna.user, { name: "script", scope: "write" });
  assert.equal((await call("token", { method: "POST", auth: bearer(api.token), body: { watchId: watchIdOf() } })).status, 403);
  // Nor does a watch token.
  assert.equal((await call("token", { method: "POST", auth: annaAuth, body: { watchId: watchIdOf() } })).status, 403);
  // The phone's device token does (native code, no cookie, no origin).
  const { deviceToken } = await registerMobileDevice(anna.user, anna.session, { installationId: randomUUID(), platform: "ios" });
  const viaDevice = await call("token", { method: "POST", auth: bearer(deviceToken), origin: null, body: { watchId: watchIdOf(), name: "Second" } });
  assert.equal(viaDevice.status, 200);
  assert.ok(issuedToken.parse(viaDevice.body).token.startsWith("fpw_"));
  // Invalid input: 400.
  assert.equal((await call("token", { method: "POST", cookie: anna.cookie, body: { watchId: "nope" } })).status, 400);
});

test("the same watch again replaces its token; at most ten watches", async () => {
  const watchId = watchIdOf();
  const first = issuedToken.parse((await call("token", { method: "POST", cookie: ben.cookie, body: { watchId } })).body);
  const second = issuedToken.parse((await call("token", { method: "POST", cookie: ben.cookie, body: { watchId } })).body);
  assert.notEqual(first.token, second.token);
  assert.equal(await watchCaller(bearer(first.token)), null);
  assert.ok(await watchCaller(bearer(second.token)));
  const listed = deviceList.parse((await call("devices", { cookie: ben.cookie })).body).watches;
  assert.equal(listed.length, 1);
  for (let i = 0; i < 9; i++)
    await run(
      "INSERT INTO watch_tokens(id,user_id,session_token,watch_id,token_hash,created_at,last_used_at) VALUES(?,?,?,?,?,?,?)",
      id(),
      ben.user.id,
      ben.session,
      watchIdOf(),
      id(),
      Date.now(),
      Date.now(),
    );
  assert.equal((await call("token", { method: "POST", cookie: ben.cookie, body: { watchId: watchIdOf() } })).status, 409);
  await run("DELETE FROM watch_tokens WHERE user_id=?", ben.user.id);
});

test("scope: a watch token is no token at all anywhere else", async () => {
  const req = (path: string) => new Request(`${ORIGIN}${path}`, { headers: { Authorization: annaAuth } });
  assert.equal(await identityFromApiToken(annaAuth), null);
  assert.equal(await identityFromRequest(req("/api/bootstrap")), null);
  assert.equal(await widgetUser(annaAuth), null);
  assert.equal(await idempotencyPrincipal(req("/api/command")), null);
  // Every route of the API but the watch's own answers a watch token as it
  // answers no token (never with the person's data).
  const { GET, POST } = await import("../app/api/[...path]/route");
  const dispatcher = await import("node:fs").then((fs) => fs.readFileSync("app/api/[...path]/route.ts", "utf8"));
  const patterns = [...dispatcher.matchAll(/^\s+\["([^"]+)", (\w+)\],$/gm)].map((m) => m[1]).filter((p) => !p.startsWith("watch/"));
  const concrete = (pattern: string) =>
    pattern
      .replace(/\[\[\.\.\.\w+\]\]/g, "x")
      .replace(/\[\.\.\.\w+\]/g, "x")
      .replace(/\[\w+\]/g, "00000000-0000-4000-8000-000000000000");
  const answer = async (method: "GET" | "POST", path: string, auth?: string) => {
    const url = `${ORIGIN}/api/${path}`;
    const request = new Request(url, { method, headers: { ...(!!auth && { Authorization: auth }), Origin: ORIGIN, "Content-Type": "application/json" }, ...(method === "POST" && { body: "{}" }) });
    try {
      const res = await (method === "GET" ? GET : POST)(request, { params: Promise.resolve({ path: path.split("/") }) });
      const body = await res.text();
      return { status: res.status, personal: body.includes(anna.user.email) || body.includes(anna.user.id) };
    } catch {
      return { status: -1, personal: false };
    }
  };
  let checked = 0;
  for (const pattern of patterns)
    for (const method of ["GET", "POST"] as const) {
      const path = concrete(pattern);
      const anonymous = await answer(method, path);
      const withWatch = await answer(method, path, annaAuth);
      assert.equal(withWatch.personal, false, `${method} /api/${path} showed the person's data to a watch token`);
      assert.ok(withWatch.status === anonymous.status || withWatch.status === 401 || withWatch.status === 403, `${method} /api/${path}: ${withWatch.status} with a watch token, ${anonymous.status} without`);
      checked++;
    }
  assert.ok(checked > 100);
});

test("a personal API token is refused by every watch route", async () => {
  const api = await createApiToken(anna.user, { name: "read", scope: "read" });
  for (const [method, action] of [["GET", "snapshot"], ["POST", "actions"], ["GET", "devices"], ["GET", "pins"], ["POST", "pins"], ["DELETE", "token"]] as const)
    assert.equal((await call(action, { method, auth: bearer(api.token), body: method === "GET" ? undefined : { actions: [] } })).status, 403, `${method} ${action}`);
});

test("snapshot: today's and overdue tasks, ETag and 304", async () => {
  const r = await snapshot(annaAuth);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const s = snapshotAnswer.parse(r.body);
  assert.equal(s.version, 1);
  assert.equal(s.today, TODAY);
  const titles = s.tasks.items.map((t) => t.title);
  assert.ok(titles.includes("Write the offer"));
  assert.ok(titles.includes("Old invoice"));
  const offer = s.tasks.items.find((t) => t.title === "Write the offer")!;
  assert.equal(offer.group, "today");
  assert.equal(s.tasks.items.find((t) => t.title === "Old invoice")!.group, "overdue");
  assert.ok(s.tasks.overdue >= 1 && s.tasks.dueToday >= 1);
  assert.equal(parseTaskId(offer.id).source, "doc");
  assert.equal(s.focus.phase, "idle");
  assert.equal(s.timer, null);
  assert.deepEqual(s.approvals, []);
  // The tag: the same content gives 304 without a body.
  const etag = r.headers.get("etag")!;
  assert.match(etag, /^"w1-/);
  assert.equal(r.headers.get("cache-control"), "private, no-cache");
  const again = await snapshot(annaAuth, { "If-None-Match": etag });
  assert.equal(again.status, 304);
  assert.equal(again.body, null);
  // A change gives a new tag.
  await writeDocument(anna.user, wid, docId, `<ul data-type="taskList">${taskItem("Write the offer", TODAY)}${taskItem("Old invoice", shiftDay(TODAY, -2))}${taskItem("Plan next week", shiftDay(TODAY, 3))}${taskItem("New one", TODAY)}</ul>`);
  assert.equal((await snapshot(annaAuth, { "If-None-Match": etag })).status, 200);
  // Without a token: 401.
  assert.equal((await call("snapshot")).status, 401);
});

test("actions: task.done is idempotent per client id; another action under the same id is 422", async () => {
  const s = await shownOn(annaAuth);
  const offer = s.tasks.items.find((t) => t.title === "Write the offer")!;
  const clientId = `done-${randomUUID()}`;
  const first = await actions(annaAuth, [{ clientId, type: "task.done", task: offer.id }]);
  assert.equal(first.status, 200);
  assert.deepEqual(actionsAnswer.parse(first.body).results[0], { clientId, type: "task.done", ok: true, done: true });
  const checked = async () => (await one<{ checked: number }>("SELECT checked FROM doc_tasks WHERE page_id=? AND text=?", docId, "Write the offer"))!.checked;
  assert.equal(Number(await checked()), 1);
  // Somebody opens it again on the web; the watch's retry changes nothing.
  const task = (await one<{ idx: number; text: string }>("SELECT idx,text FROM doc_tasks WHERE page_id=? AND text=?", docId, "Write the offer"))!;
  await command(anna.user, { action: "task.update", pageId: docId, rowId: null, index: Number(task.idx), text: task.text, checked: false });
  const [replay] = await outcomes(annaAuth, [{ clientId, type: "task.done", task: offer.id }]);
  assert.equal(replay.replayed, true);
  assert.equal(replay.ok, true);
  assert.equal(Number(await checked()), 0);
  // The same id with other parameters.
  const [other] = await outcomes(annaAuth, [{ clientId, type: "task.done", task: offer.id, done: false }]);
  assert.equal(other.ok, false);
  assert.equal(other.status, 422);
  // The phone bridge (device token) shares the log: the same client id is the same action.
  const { deviceToken } = await registerMobileDevice(anna.user, anna.session, { installationId: randomUUID(), platform: "ios" });
  const [bridged] = await outcomes(bearer(deviceToken), [{ clientId, type: "task.done", task: offer.id }]);
  assert.equal(bridged.replayed, true);
});

test("actions: postpone, capture as task, timer, focus; each on its own, one failing does not stop the rest", async () => {
  const s = await shownOn(annaAuth);
  const invoice = s.tasks.items.find((t) => t.title === "Old invoice")!;
  const r = await actions(annaAuth, [
    { clientId: `p-${randomUUID()}`, type: "task.postpone", task: invoice.id, until: "tomorrow" },
    { clientId: `bad-${randomUUID()}`, type: "task.done", task: "d:nonsense" },
    { clientId: `c-${randomUUID()}`, type: "capture", text: "Call the plumber", target: "task", workspaceId: wid },
    { clientId: `f-${randomUUID()}`, type: "focus.start", minutes: 25, breakMinutes: 5 },
  ]);
  assert.equal(r.status, 200);
  const [postponed, bad, captured, focus] = actionsAnswer.parse(r.body).results;
  assert.equal(postponed.ok, true, JSON.stringify(postponed));
  assert.equal(postponed.due, shiftDay(TODAY, 1));
  assert.equal((await one<{ due: string }>("SELECT due FROM doc_tasks WHERE page_id=? AND text=?", docId, "Old invoice"))!.due, shiftDay(TODAY, 1));
  assert.deepEqual([bad.ok, bad.status], [false, 400]);
  assert.equal(captured.ok, true, JSON.stringify(captured));
  assert.ok(captured.pageId);
  assert.equal(focus.ok, true);
  assert.equal(focus.focus?.phase, "focus");
  const [stopped] = await outcomes(annaAuth, [{ clientId: `fs-${randomUUID()}`, type: "focus.stop" }]);
  assert.equal(stopped.focus?.phase, "idle");
  // "nextWeek": the next Monday.
  assert.equal(postponeDay("nextWeek", "2026-12-21"), "2026-12-28"); // a Monday → the next one
  assert.equal(postponeDay("nextWeek", "2026-12-24"), "2026-12-28");
  assert.equal(postponeDay("2027-01-05", "2026-12-24"), "2027-01-05");
});

test("actions: never more than the person may – a viewer cannot tick off or capture into a page they only read", async () => {
  const benWatch = await issue(ben);
  const s = await shownOn(bearer(benWatch.token));
  // Ben sees no tasks of Anna's pages unless given to him.
  assert.ok(!s.tasks.items.some((t) => t.title === "Write the offer"));
  const annas = (await shownOn(annaAuth)).tasks.items;
  const offer = annas.find((t) => t.title === "Write the offer")!;
  const r = await outcomes(bearer(benWatch.token), [
    { clientId: `x-${randomUUID()}`, type: "task.done", task: offer.id },
    { clientId: `y-${randomUUID()}`, type: "capture", text: "Sneaky", target: "inbox", targetId: docId },
  ]);
  for (const result of r) {
    assert.equal(result.ok, false);
    assert.ok(result.status === 403 || result.status === 404, JSON.stringify(result));
  }
  // Cleo is no member at all.
  const cleoWatch = await issue(cleo);
  const [c] = await outcomes(bearer(cleoWatch.token), [{ clientId: `z-${randomUUID()}`, type: "task.done", task: offer.id }]);
  assert.equal(c.ok, false);
  assert.ok(c.status === 403 || c.status === 404);
});

test("pins: only writable fields of a quick kind; quick.set only on pinned fields, within the property's limits", async () => {
  // Pinning from the phone app (its session).
  const pin = async (body: JsonMembers, acc: Acc = anna) => await call("pins", { method: "POST", cookie: acc.cookie, body });
  const water = await pin({ pageId: healthId, rowId: todayRow, fieldId: "water", label: "Water" });
  assert.equal(water.status, 200, JSON.stringify(water.body));
  const state = await pin({ pageId: healthId, rowId: todayRow, fieldId: "state" });
  assert.equal(state.status, 200);
  // The same pin again is the same pin.
  const waterPin = savedPin.parse(water.body).pin.id,
    statePin = savedPin.parse(state.body).pin.id;
  assert.equal(savedPin.parse((await pin({ pageId: healthId, rowId: todayRow, fieldId: "water" })).body).pin.id, waterPin);
  // A date property is no quick action; a viewer may not pin; a stranger finds nothing.
  assert.equal((await pin({ pageId: healthId, rowId: todayRow, fieldId: "day" })).status, 400);
  assert.equal((await pin({ pageId: healthId, rowId: todayRow, fieldId: "water" }, ben)).status, 403);
  assert.equal((await pin({ pageId: healthId, rowId: todayRow, fieldId: "water" }, cleo)).status, 404);
  // The watch's own token never pins.
  assert.equal((await call("pins", { method: "POST", auth: annaAuth, body: { pageId: healthId, rowId: todayRow, fieldId: "water" } })).status, 403);

  const quick = (await shownOn(annaAuth)).quick;
  const waterEntry = quick.find((q) => q.fieldId === "water")!;
  assert.deepEqual([waterEntry.kind, waterEntry.value, waterEntry.canEdit], ["number", 2, true]);
  assert.deepEqual(quick.find((q) => q.fieldId === "state")!.options, ["Todo", "Doing", "Done"]);

  const set = async (body: JsonMembers) => (await outcomes(annaAuth, [{ clientId: `q-${randomUUID()}`, type: "quick.set", ...body }]))[0];
  assert.equal((await set({ pinId: waterPin, rowId: todayRow, delta: 1 })).value, 3);
  assert.equal((await set({ pinId: waterPin, rowId: todayRow, value: 10 })).value, 10);
  assert.equal((await set({ pinId: statePin, rowId: todayRow, value: "Doing" })).value, "Doing");
  const cells = async (rowId: string) => {
    const parsed: Row["cells"] = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells);
    return parsed;
  };
  assert.deepEqual([(await cells(todayRow)).water, (await cells(todayRow)).state], [10, "Doing"]);
  // Limits: an option that does not exist, a text for a number, a delta on a select.
  assert.equal((await set({ pinId: statePin, rowId: todayRow, value: "Hacked" })).status, 400);
  assert.equal((await set({ pinId: waterPin, rowId: todayRow, value: "many" })).status, 400);
  assert.equal((await set({ pinId: statePin, rowId: todayRow, delta: 1 })).status, 400);
  // Only the pinned record: the other record of the same database, and an unpinned field, are refused.
  assert.equal((await set({ pinId: waterPin, rowId: otherRow, value: 99 })).status, 403);
  assert.equal((await cells(otherRow)).water, 0);
  assert.equal((await set({ pinId: randomUUID(), rowId: todayRow, value: true })).status, 403);
  // Ben's watch cannot use Anna's pin.
  const benWatch = await issue(ben);
  const benSet = (await outcomes(bearer(benWatch.token), [{ clientId: `b-${randomUUID()}`, type: "quick.set", pinId: waterPin, rowId: todayRow, value: 1 }]))[0];
  assert.equal(benSet.status, 403);
  // Pinned, but the person lost the right to write: refused, as on the web.
  await run("INSERT INTO members VALUES(?,?,?)", wid, cleo.user.id, "editor");
  const cleoPin = await pin({ pageId: healthId, rowId: todayRow, fieldId: "note" }, cleo);
  assert.equal(cleoPin.status, 200, JSON.stringify(cleoPin.body));
  await run("UPDATE members SET role='viewer' WHERE workspace_id=? AND user_id=?", wid, cleo.user.id);
  const cleoWatch = await issue(cleo);
  const lost = (await outcomes(bearer(cleoWatch.token), [{ clientId: `l-${randomUUID()}`, type: "quick.set", pinId: savedPin.parse(cleoPin.body).pin.id, rowId: todayRow, value: "x" }]))[0];
  assert.equal(lost.status, 403);
  assert.equal((await shownOn(bearer(cleoWatch.token))).quick.every((q) => !q.canEdit), true);
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, cleo.user.id);
  // Removing a pin ends its quick action.
  assert.equal(removal.parse((await call("pins", { method: "DELETE", cookie: anna.cookie, query: `id=${statePin}` })).body).removed, true);
  assert.equal((await set({ pinId: statePin, rowId: todayRow, value: "Done" })).status, 403);
});

test("habits: only pinned habit databases", async () => {
  const habitsId = await makeDatabase(anna.user, wid, sid, "Habits", [
    { id: "title", name: "Name", type: "text" },
    { id: "day", name: "Day", type: "date" },
    { id: "read", name: "Read", type: "checkbox" },
  ]);
  const tick = async () => (await outcomes(annaAuth, [{ clientId: `h-${randomUUID()}`, type: "habit.tick", pageId: habitsId, fieldId: "read" }]))[0];
  assert.equal((await tick()).status, 403);
  assert.equal((await call("pins", { method: "POST", cookie: anna.cookie, body: { kind: "habits", pageId: habitsId } })).status, 200);
  const done = await tick();
  assert.equal(done.ok, true, JSON.stringify(done));
  const habit = (await shownOn(annaAuth)).habits.find((h) => h.pageId === habitsId)!;
  assert.equal(habit.done, 1);
  assert.equal(habit.items[0].done, true);
});

test("chat: unread conversations with their last messages, reply once per client id; encrypted spaces left out", async () => {
  await command(anna.user, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
  await run("UPDATE members SET role='editor' WHERE workspace_id=? AND user_id=?", wid, ben.user.id);
  const benWatch = await issue(ben);
  const channel = createdResult(await command(anna.user, { action: "chat.dm.open", workspaceId: wid, userIds: [ben.user.id] })).id;
  await command(anna.user, { action: "chat.send", channelId: channel, text: "Hello Ben, coffee?" });
  const chat = (await shownOn(bearer(benWatch.token))).chat;
  const conversation = chat.conversations.find((c) => c.id === channel);
  assert.ok(conversation, JSON.stringify(chat));
  assert.equal(conversation!.messages.at(-1)!.text, "Hello Ben, coffee?");
  assert.equal(conversation!.canReply, true);
  const clientId = `r-${randomUUID()}`;
  const reply = async () => (await outcomes(bearer(benWatch.token), [{ clientId, type: "chat.reply", conversation: channel, text: "Yes!" }]))[0];
  const first = await reply();
  assert.equal(first.ok, true, JSON.stringify(first));
  // The log lost (another instance, a race): the message id from the client id still sends one message.
  await run("DELETE FROM watch_action_log WHERE client_id=?", clientId);
  await reply();
  assert.equal((await all("SELECT id FROM chat_messages WHERE channel_id=? AND text LIKE '%Yes!%'", channel)).length, 1);
  // An encrypted space's channel is never in the snapshot.
  const secretChannel = createdResult(await command(anna.user, { action: "chat.channel.create", spaceId: sid, name: "Geheim" })).id;
  await command(anna.user, { action: "chat.send", channelId: secretChannel, text: "hidden text" });
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", sid);
  try {
    const snap = JSON.stringify(jsonMembers((await snapshot(bearer(benWatch.token))).body).chat);
    assert.ok(!snap.includes("hidden text"), snap);
    const refused = (await outcomes(bearer(benWatch.token), [{ clientId: `e-${randomUUID()}`, type: "chat.reply", conversation: secretChannel, text: "x" }]))[0];
    assert.equal(refused.ok, false);
  } finally {
    await run("UPDATE spaces SET encrypted=0 WHERE id=?", sid);
  }
});

test("journal: the question of the day, mood and an entry under the question", async () => {
  const journalId = createdResult(await command(anna.user, { action: "page.create", workspaceId: wid, spaceId: sid, title: "Journal", kind: "journal" })).id;
  const s = (await shownOn(annaAuth)).journal;
  assert.ok(s);
  assert.equal(s.id, journalId);
  assert.equal(s.question.text, withContentLocale("en", () => journalQuestion(TODAY).text));
  assert.equal(s.moodTracker, "mood");
  const r = (await outcomes(annaAuth, [{ clientId: `j-${randomUUID()}`, type: "journal.answer", mood: 4, text: "The sun was out.", questionId: s.question.id }]))[0];
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(r.dayId);
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", r.dayId))!.html;
  assert.match(html, /The sun was out\./);
  assert.ok(html.includes(withContentLocale("en", () => journalQuestion(TODAY).text)));
  assert.equal((await shownOn(annaAuth)).journal?.mood, 4);
  assert.equal((await outcomes(annaAuth, [{ clientId: `j2-${randomUUID()}`, type: "journal.answer", mood: 9 }]))[0].status, 400);
});

test("voice notes: uploaded with the watch token, captured into the inbox once, never another person's", async () => {
  // Anna's inbox: her capture database.
  await run("INSERT INTO capture_targets(user_id,workspace_id,page_id) VALUES(?,?,?)", anna.user.id, wid, healthId);
  const form = new FormData();
  // A tiny M4A ("ftyp" box).
  const m4a = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypM4A "), Buffer.alloc(12)]);
  form.append("file", new File([m4a], "note.m4a", { type: "audio/mp4" }));
  const encoded = new Response(form);
  const bytes = Buffer.from(await encoded.arrayBuffer());
  const upload = async (auth: string) =>
    await route.POST(
      new Request(`${ORIGIN}/api/watch/audio`, { method: "POST", headers: { Authorization: auth, "Content-Type": encoded.headers.get("content-type")!, "Content-Length": String(bytes.length) }, body: bytes }),
      { params: Promise.resolve({ action: "audio" }) },
    );
  const res = await upload(annaAuth);
  const body = z.object({ audioId: z.string() }).parse(await res.json());
  assert.equal(res.status, 200, JSON.stringify(body));
  const benWatch = await issue(ben);
  const stolen = (await outcomes(bearer(benWatch.token), [{ clientId: `a-${randomUUID()}`, type: "capture", audioId: body.audioId, text: "mine now" }]))[0];
  assert.equal(stolen.status, 404);
  const captured = (await outcomes(annaAuth, [{ clientId: `a-${randomUUID()}`, type: "capture", audioId: body.audioId, text: "Groceries" }]))[0];
  assert.equal(captured.ok, true, JSON.stringify(captured));
  assert.ok(captured.rowId);
  assert.equal(await one("SELECT 1 FROM watch_audio WHERE id=?", body.audioId), undefined);
});

test("revoking: from the settings, by the watch itself, and with the phone's session", async () => {
  const one_ = await issue(anna);
  assert.ok(await watchCaller(bearer(one_.token)));
  const listed = deviceList.parse((await call("devices", { cookie: anna.cookie })).body).watches;
  assert.ok(listed.some((w) => w.id === one_.id));
  // Ben cannot revoke Anna's watch.
  assert.equal(removal.parse((await call("token", { method: "DELETE", cookie: ben.cookie, query: `id=${one_.id}` })).body).removed, false);
  assert.equal(removal.parse((await call("token", { method: "DELETE", cookie: anna.cookie, query: `id=${one_.id}` })).body).removed, true);
  assert.equal(await watchCaller(bearer(one_.token)), null);
  assert.equal((await snapshot(bearer(one_.token))).status, 401);
  // The watch signs itself out.
  const two = await issue(anna);
  assert.equal(removal.parse((await call("token", { method: "DELETE", auth: bearer(two.token), origin: null })).body).ok, true);
  assert.equal(await watchCaller(bearer(two.token)), null);
  // Signing out on the phone (the session ends) signs the watch out too.
  const phone = await account("Phone");
  const three = await issue(phone);
  assert.ok(await watchCaller(bearer(three.token)));
  await run("DELETE FROM sessions WHERE token=?", phone.session);
  assert.equal(await watchCaller(bearer(three.token)), null);
  assert.equal(await one("SELECT 1 FROM watch_tokens WHERE id=?", three.id), undefined);
  // A watch unused for 90 days signs out.
  const four = await issue(anna);
  await run("UPDATE watch_tokens SET last_used_at=? WHERE id=?", Date.now() - 91 * 86_400_000, four.id);
  assert.equal(await watchCaller(bearer(four.token)), null);
});

test("rate limits: tokens per hour, actions per minute", async () => {
  const busy = await account("Busy");
  let last = 0;
  for (let i = 0; i < 11; i++) last = (await call("token", { method: "POST", cookie: busy.cookie, body: { watchId: watchIdOf() } })).status;
  assert.equal(last, 429);
  const watch = await issue(anna);
  let status = 200;
  for (let i = 0; i < 32 && status === 200; i++) status = (await actions(bearer(watch.token), [{ clientId: `t-${randomUUID()}`, type: "timer.stop" }])).status;
  assert.equal(status, 429);
});

test("review fixes: a browser session issues no watch token; a foreign page's task answers like a missing one", async () => {
  const browser = id();
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", hash(browser), anna.user.id, "[]", Date.now() + 3600_000);
  assert.equal((await call("token", { method: "POST", cookie: browser, body: { watchId: watchIdOf() } })).status, 403);
  // Cleo has no access to Anna's document: a made-up key and a real one answer the same.
  const cleoWatch = await issue(cleo);
  const real = (await shownOn(annaAuth)).tasks.items.find((t) => t.title === "Write the offer")!.id;
  const made = `d:${docId}::0:${"A".repeat(22)}`;
  const results = await outcomes(bearer(cleoWatch.token), [
    { clientId: `o1-${randomUUID()}`, type: "task.done", task: real },
    { clientId: `o2-${randomUUID()}`, type: "task.done", task: made },
    { clientId: `o3-${randomUUID()}`, type: "task.postpone", task: made, until: "tomorrow" },
  ]);
  assert.deepEqual(results.map((r) => r.status), [404, 404, 404]);
});

test("review fixes: the app forgetting the server signs its watches out; no session kept alive without the phone", async () => {
  const phone = await account("Forgetful");
  const { deviceToken } = await registerMobileDevice(phone.user, phone.session, { installationId: randomUUID(), platform: "ios" });
  const issued = issuedToken.parse((await call("token", { method: "POST", auth: bearer(deviceToken), origin: null, body: { watchId: watchIdOf() } })).body);
  assert.ok(await watchCaller(bearer(issued.token)));
  // A second watch of the same session, the device already gone: the session is not extended.
  assert.equal(await unregisterByDeviceToken(bearer(deviceToken)), true);
  assert.equal(await watchCaller(bearer(issued.token)), null);
  const other = await account("NoPhone");
  const lonely = await issue(other);
  await run("UPDATE sessions SET remember=1,last_seen=0,created_at=? WHERE token=?", Date.now(), other.session);
  const before = (await one<{ expires: number }>("SELECT expires FROM sessions WHERE token=?", other.session))!.expires;
  assert.ok(await watchCaller(bearer(lonely.token)));
  assert.equal((await one<{ expires: number; last_seen: number }>("SELECT expires FROM sessions WHERE token=?", other.session))!.expires, before);
});

test("review fixes: waiting voice notes are capped per person, orphaned files swept, files go with the account", async () => {
  const { storeWatchAudio } = await import("../modules/mobile/watch-actions");
  const person = await account("Talker");
  const m4a = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypM4A "), Buffer.alloc(12)]);
  const ids: string[] = [];
  for (let i = 0; i < MAX_WAITING_AUDIO; i++) ids.push((await storeWatchAudio(person.user, { name: "n.m4a", type: "audio/mp4", bytes: m4a })).audioId);
  await assert.rejects(storeWatchAudio(person.user, { name: "n.m4a", type: "audio/mp4", bytes: m4a }), (e: { status?: number }) => e.status === 409);
  const { existsSync, writeFileSync, utimesSync } = await import("node:fs");
  assert.ok(ids.every((a) => existsSync(watchAudioPath(a))));
  await removeWatchAudioOf(person.user.id);
  assert.ok(ids.every((a) => !existsSync(watchAudioPath(a))));
  // A file without a row, older than a day, goes with the sweep; a fresh one stays.
  const orphan = watchAudioPath(randomUUID()),
    fresh = watchAudioPath(randomUUID());
  writeFileSync(orphan, m4a);
  writeFileSync(fresh, m4a);
  const old = (Date.now() - 2 * 86_400_000) / 1000;
  utimesSync(orphan, old, old);
  assert.ok(watchAudioDir());
  await sweepWatch();
  assert.equal(existsSync(orphan), false);
  assert.equal(existsSync(fresh), true);
});

test("the agenda's timed events are instants, their day is the watch's", async () => {
  const eve = await account("eve-agenda");
  const ws = await createWorkspace(eve.user.id, "Agenda");
  const page = id(),
    row = id(),
    space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? LIMIT 1", ws))!.id;
  const tomorrow = shiftDay(TODAY, 1);
  // Half past midnight in Tokyo tomorrow: still today in UTC.
  const start = new Date(Date.parse(`${tomorrow}T00:30:00+09:00`));
  await run("INSERT INTO pages(id,workspace_id,space_id,kind,title,position,created_by) VALUES(?,?,?,'database','Dates',0,?)", page, ws, space, eve.user.id);
  await run(
    "INSERT INTO databases(page_id,fields,views) VALUES(?,?,?)",
    page,
    JSON.stringify([{ id: "title", name: "Title", type: "text" }, { id: "when", name: "When", type: "date" }]),
    JSON.stringify([{ id: "cal", name: "Cal", type: "calendar", filters: [], sorts: [], dateField: "when" }]),
  );
  await run("INSERT INTO rows(id,page_id,cells,position) VALUES(?,?,?,0)", row, page, JSON.stringify({ title: "Early", when: start.toISOString() }));
  const { watchSnapshot } = await import("../modules/mobile/watch-snapshot");
  const now = Date.parse(`${TODAY}T03:00:00Z`);
  const { deviceToken } = await registerMobileDevice(eve.user, eve.session, { installationId: randomUUID(), platform: "ios" });
  const caller = (await watchCaller(bearer(deviceToken)))!;
  const agenda = async (zone: string) => (await watchSnapshot(caller, { today: TODAY, zone }, now)).body.agenda;
  assert.deepEqual((await agenda("Asia/Tokyo")).map((e) => [e.start, e.day]), [[start.toISOString(), "tomorrow"]]);
  assert.deepEqual((await agenda("UTC")).map((e) => [e.start, e.day]), [[start.toISOString(), "today"]]);
});
