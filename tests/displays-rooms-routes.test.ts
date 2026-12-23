// Displays and rooms together (#1472 to #1474, docs/specs/displays.md), over
// the instance's one catch-all route as a TV and a browser use it: rooms and
// a meeting by members, pairing and assigning by an administrator, the state
// and the content on the screen, booking at the door, a conflict, the
// check-in, a private booking – and the end of it when the display is
// removed. Nothing here calls a library function of either part.
import { inRequestScope } from "./helpers/next-request";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-displays-rooms-"));
process.env.APP_URL = "http://localhost:3000";
process.env.FLOWPLAN_SECURITY_LOG = "off";
const { id, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const route = (await import("../app/api/[...path]/route")) as unknown as Record<string, (req: Request, ctx: unknown) => Promise<Response>>;

const ORIGIN = "http://localhost:3000";
const ZONE = "Europe/Berlin";
type Answer = { status: number; headers: Headers; body: Record<string, any> };
async function send(path: string, headers: Record<string, string>, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<Answer> {
  const url = new URL(`/api/${path}`, ORIGIN);
  const req = Object.assign(new Request(url, { method, headers: { "Accept-Language": "en", "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.9", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), { nextUrl: url });
  const { value } = await inRequestScope(req, () => route[method](req, { params: Promise.resolve({ path: url.pathname.split("/").slice(2) }) }));
  const text = await value.text();
  return { status: value.status, headers: value.headers, body: text ? JSON.parse(text) : {} };
}
async function person(name: string, groups: string[] = []) {
  const uid = id(),
    cookie = randomUUID();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(cookie).digest("hex"), uid, JSON.stringify(groups), Date.now() + 3_600_000);
  const headers = { cookie: `flowplan_session=${cookie}`, origin: ORIGIN };
  const ok = async (path: string, body?: unknown) => {
    const answer = await send(path, headers, body);
    assert.equal(answer.status, 200, `${path}: ${JSON.stringify(answer.body).slice(0, 300)}`);
    return answer.body;
  };
  return { uid, headers, ok, act: (body: object) => ok("command", body) };
}
const anna = await person("Anna", ["flowplan-admins"]);
const ben = await person("Ben");
const wid = await createWorkspace(anna.uid, "Office");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.uid, "editor");
const sid = (await anna.ok(`bootstrap?workspace=${wid}`)).spaces[0].id as string;
await anna.act({ action: "workspace.modules", workspaceId: wid, turnOn: ["scheduling"] });
const local = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(ZONE).toPlainDateTime().toString({ smallestUnit: "minute" });
const MIN = 60_000;

test("from the code on the screen to the booking at the door, and its end", async () => {
  // What the office has: a dashboard, a page, two rooms.
  const dash = (await anna.act({ action: "page.create", workspaceId: wid, spaceId: sid, title: "Sales", kind: "dashboard" })).id;
  await anna.act({ action: "dashboard.save", pageId: dash, tiles: [{ id: "text", type: "text", size: "large", title: "Info", text: "Hello team" }] });
  const page = (await anna.act({ action: "page.create", workspaceId: wid, spaceId: sid, title: "House rules", kind: "document" })).id;
  const wifi = { title: "Guest Wi-Fi", text: "Network: Guests", qr: "WIFI:T:WPA;S:Guests;P:example;;" };
  const created = await anna.ok("rooms/admin", { action: "create", room: { name: "Alster", capacity: 8, equipment: ["screen"], timeZone: ZONE, checkin: true, guestQr: [wifi] } });
  const roomId = created.rooms[0].id as string;
  // Longer than a display's code holds, in bytes: refused.
  assert.equal((await send("rooms/admin", anna.headers, { action: "create", room: { name: "Elbe", capacity: 4, timeZone: ZONE, guestQr: [{ ...wifi, qr: "ü".repeat(107) }] } })).status, 400);
  // Members choose the room without learning its codes, and may not administer.
  assert.deepEqual((await ben.ok(`rooms?workspace=${wid}`)).rooms.map((r: object) => Object.keys(r).sort()), [["building", "capacity", "checkinMin", "equipment", "external", "floor", "id", "name"]]);
  assert.equal((await send("rooms/admin", ben.headers)).status, 403);

  // Pairing: off, on, a code, an administrator.
  const device = { deviceId: randomUUID(), platform: "tvos", model: "Apple TV 4K", appVersion: "1.5.0", osVersion: "19.1", lang: "en" };
  assert.deepEqual([(await send("display/pair", {}, device)).body.code], ["displays_off"]);
  await anna.act({ action: "admin.settings", settings: { displays: true } });
  const asked = (await send("display/pair", {}, device)).body;
  assert.equal((await send("admin/displays", ben.headers, { action: "pair", code: asked.code, name: "Alster", kind: "room", workspaceId: wid, roomId, zone: ZONE })).status, 403);
  const display = (await anna.ok("admin/displays", { action: "pair", code: asked.code, name: "Alster", kind: "room", workspaceId: wid, roomId, zone: ZONE })).paired as string;
  const { token } = (await send("display/pair/poll", {}, { pairId: asked.pairId, secret: asked.secret })).body;
  const tv = { Authorization: `Bearer ${token}` };
  // The token opens nothing else.
  for (const path of [`bootstrap?workspace=${wid}`, `rooms?workspace=${wid}`, "rooms/admin", "admin/displays", `pages/${page}`]) assert.equal((await send(path, tv)).status, 401, path);

  // Assigning, then what the screen reads.
  await anna.ok("admin/displays", {
    action: "content",
    id: display,
    items: [
      { type: "dashboard", config: { pageId: dash }, seconds: null, slot: "" },
      { type: "page", config: { pageId: page }, seconds: 20, slot: "" },
      { type: "roomPlan", config: { roomIds: [roomId] }, seconds: null, slot: "" },
    ],
    schedule: { power: [], slots: [] },
    rotateSeconds: 30,
  });
  const state = async () => (await send("display/state", tv)).body;
  const first = await send("display/state", tv);
  assert.deepEqual(first.body.playlist.items.map((i: { type: string; title: string }) => [i.type, i.title]), [["dashboard", "Sales"], ["page", "House rules"], ["roomPlan", ""]]);
  assert.deepEqual([first.body.room.name, first.body.room.status, first.body.room.current], ["Alster", "free", null]);
  assert.deepEqual([first.body.room.guestQr[0].title, first.body.room.guestQr[0].qr], [wifi.title, wifi.qr]);
  assert.deepEqual([first.body.features.book, first.body.features.calls], [true, false]);
  assert.equal((await send("display/state", { ...tv, "If-None-Match": first.headers.get("etag")! })).status, 304);
  const [dashboard, document, planItem] = first.body.playlist.items;
  const shown = (await send(`display/content/${dashboard.id}`, tv)).body;
  assert.deepEqual([shown.type, shown.rev, shown.body.tiles[0].type], ["dashboard", dashboard.rev, "text"]);
  assert.match(JSON.stringify(shown.body), /Hello team/);
  assert.equal((await send(`display/content/${document.id}`, tv)).body.type, "page");
  assert.deepEqual((await send(`display/content/${planItem.id}`, tv)).body.body.rooms.map((r: { name: string; status: string }) => [r.name, r.status]), [["Alster", "free"]]);

  // Book at the door; somebody is faster the second time.
  const act = async (action: string, body: object, headers = tv) => await send(`display/room/${action}`, { ...headers, "Idempotency-Key": randomUUID() }, body);
  const booked = await act("book", { minutes: 15 });
  assert.deepEqual([booked.status, booked.body.state.room.status, booked.body.state.room.current.private, booked.body.state.room.current.checkin.done], [200, "busy", true, true]);
  const conflict = await act("book", { minutes: 15 });
  assert.deepEqual([conflict.status, conflict.body.code, conflict.body.state.room.status], [409, "conflict", "busy"]);
  assert.match(conflict.body.error, /already taken/);
  // … and a member at a desk finds it taken too.
  const meeting = { action: "scheduling.create", workspaceId: wid, title: "Salary round", start: local(Date.now() - MIN), timeZone: ZONE, duration: 60, room: { id: roomId } };
  assert.equal((await send("command", ben.headers, meeting)).status, 409);
  assert.equal((await act("end", { booking: booked.body.state.room.current.id })).body.state.room.status, "free");

  // A member's meeting: private until its organizer says otherwise, waiting
  // for somebody to check in.
  const planned = await ben.act(meeting);
  const waiting = await state();
  assert.equal(waiting.room.status, "checkin");
  assert.ok(waiting.room.current.private && !("title" in waiting.room.current) && !("organizer" in waiting.room.current));
  assert.doesNotMatch(JSON.stringify([waiting, await anna.ok("admin/displays"), (await send(`display/content/${planItem.id}`, tv)).body]), /Salary/);
  const inside = await act("checkin", { booking: waiting.room.current.id });
  assert.deepEqual([inside.body.state.room.status, inside.body.state.room.current.checkin.done], ["busy", true]);
  await ben.act({ action: "scheduling.update", meetingId: planned.id, room: { id: roomId, show: true } });
  const open = (await state()).room.current;
  assert.deepEqual([open.title, open.organizer, open.checkin.done], ["Salary round", "Ben", true]);
  assert.equal((await act("extend", { booking: open.id, minutes: 15 })).body.state.room.current.end, open.end + 15 * MIN);

  // The person who assigned the content is gone from the workspace: it is
  // gone from the screen, the room stays.
  await run("UPDATE members SET role='owner' WHERE workspace_id=? AND user_id=?", wid, ben.uid);
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, anna.uid);
  const without = await state();
  assert.ok(!without.playlist.items.some((i: { type: string }) => i.type === "dashboard" || i.type === "page"));
  assert.equal((await send(`display/content/${dashboard.id}`, tv)).body.type, "unavailable");
  assert.equal(without.room.name, "Alster");

  // An administrator closes the room to the workspace: the display has none.
  await run("UPDATE rooms SET all_workspaces=0 WHERE id=?", roomId);
  assert.equal((await state()).room, null);
  assert.equal((await act("book", { minutes: 15 })).status, 403);
  assert.equal((await anna.ok("admin/displays")).displays[0].room, null);
  await run("UPDATE rooms SET all_workspaces=1 WHERE id=?", roomId);
  assert.equal((await state()).room.name, "Alster");

  // The room goes, then the display itself.
  await anna.ok("rooms/admin", { action: "delete", id: roomId });
  assert.equal((await state()).room, null);
  assert.equal((await act("book", { minutes: 15 })).status, 403);
  await anna.ok("admin/displays", { action: "remove", id: display });
  for (const answer of [await send("display/state", tv), await act("book", { minutes: 15 })]) assert.deepEqual([answer.status, answer.body.code], [401, "unauthorized"]);
});
