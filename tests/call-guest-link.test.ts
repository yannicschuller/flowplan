// A guest link for a running call (#974, lib/scheduling/call-guest-link.ts):
// only the call's moderators make one, only with guest links switched on,
// the same waiting room and rules as a meeting's guests, recording consent
// as for them, it ends with the call or when revoked, and it reaches
// nothing but that one call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-call-guest-link-"));
process.env.APP_URL = "https://flowplan.example.test";
const { id, run, one } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { setWorkspaceModules } = await import("../lib/workspace-modules");
const store = await import("../lib/calls/store");
const { watchCall } = await import("../lib/calls/hub");
const links = await import("../lib/scheduling/call-guest-link");
const guests = await import("../lib/scheduling/guests");
const guestCall = await import("../lib/scheduling/guest-call");
const { readToken, signToken } = await import("../lib/scheduling/tokens");
const { ask, sentAway } = await import("../components/scheduling/guest-answer");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.com`);
  return { id: uid, name, email: `${uid}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const fails = async (fn: () => unknown, status: number) =>
  assert.rejects(async () => fn(), (e: { status?: number; name?: string }) => e.status === status || (status === 400 && e.name === "ZodError"));
const tokenOf = (url: string | null) => /\/meet\/([A-Za-z0-9_.-]+)$/.exec(url ?? "")![1];

const mara = await user("Mara"),
  ben = await user("Ben"),
  vera = await user("Vera"),
  wid = await createWorkspace(mara.id, "Calls"),
  boot = await bootstrap(mara, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
const newPage = async (title: string) => ((await command(mara, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title, kind: "whiteboard" })) as { id: string }).id;
const board = await newPage("Board");
await setWorkspaceModules(mara, { workspaceId: wid, turnOn: ["calls"] });

test("only the call's moderators make the link, and only with guest links switched on", async () => {
  const mc = id(),
    vc = id();
  const { call } = await store.joinCall(mara, { kind: "page", id: board }, mc);
  await store.joinCall(vera, { kind: "page", id: board }, vc);
  // Guest links off: the call screen hides it, creating is refused.
  assert.equal((await links.callGuestLink(mara, call.id)).available, false);
  await fails(() => links.setCallGuestLink(mara, call.id, { mode: "on" }), 403);
  await setWorkspaceModules(mara, { workspaceId: wid, turnOn: ["scheduling", "guestlinks"] });
  // Vera reads the page and comments: she speaks, but does not moderate.
  await fails(() => links.setCallGuestLink(vera, call.id, { mode: "on" }), 403);
  await fails(() => links.callGuestLink(vera, call.id), 403);
  // Ben edits the page but is not in the call.
  await fails(() => links.setCallGuestLink(ben, call.id, { mode: "on" }), 409);
  const made = await links.setCallGuestLink(mara, call.id, { mode: "on" });
  assert.equal(made.available, true);
  assert.ok(made.url?.startsWith("https://flowplan.example.test/meet/"));
  const token = tokenOf(made.url);
  assert.ok(readToken(token, "call"), "a call's link");
  assert.equal(readToken(token, "guest"), null, "no meeting's guest link");
  assert.equal(readToken(token, "respond"), null);
  // "on" again keeps the link.
  assert.equal((await links.setCallGuestLink(mara, call.id, { mode: "on" })).url, made.url);
  // Off with the switch: the link stops working, and cannot be made again.
  await setWorkspaceModules(mara, { workspaceId: wid, turnOff: ["guestlinks"] });
  await fails(() => guests.guestLanding(token), 404);
  await fails(() => links.setCallGuestLink(mara, call.id, { mode: "on" }), 403);
  await setWorkspaceModules(mara, { workspaceId: wid, turnOn: ["guestlinks"] });
  assert.equal((await guests.guestLanding(token)).kind, "call");
  await store.leaveCall(vera, call.id, vc);
  await store.leaveCall(mara, call.id, mc);
});

test("guests wait, are let in, join only this call – and the link ends with it", async () => {
  const page = await newPage("Workshop");
  const mc = id();
  const { call } = await store.joinCall(mara, { kind: "page", id: page }, mc);
  const token = tokenOf((await links.setCallGuestLink(mara, call.id, { mode: "on" })).url);
  const landing = await guests.guestLanding(token);
  assert.deepEqual([landing.kind, landing.title, landing.call, landing.share], ["call", "Workshop", true, null]);
  const g = await guests.knock(token, " Gina <b>Gast</b> ", "addr-1");
  const auth = { t: token, guest: g.guest, key: g.key };
  assert.equal((await guests.guestState(token, g.guest, g.key)).state, "waiting");
  // The moderator sees who waits; waiting guests cannot join.
  const waiting = await links.callGuestLink(mara, call.id);
  assert.deepEqual(waiting.guests.map((x) => [x.name, x.state]), [["Gina bGast/b", "waiting"]]);
  await fails(() => guestCall.guestJoin(auth, id()), 403);
  // No meeting organiser to tell: no notification.
  assert.equal(await one("SELECT 1 FROM notifications WHERE subtype='meeting_guest'"), undefined);
  await links.admitCallGuest(mara, call.id, g.guest, true);
  const gc = id();
  const joined = await guestCall.guestJoin(auth, gc);
  assert.equal(joined.call.id, call.id);
  const people = (await store.callViewOf(call.id))!.people;
  assert.deepEqual(people.map((p) => [p.name, !!p.guest]), [["Mara", false], ["Gina bGast/b", true]]);
  // Their connection to the media server broke: a fresh token, for this call only.
  assert.deepEqual(await guestCall.guestToken(auth, call.id, gc), { kind: "mesh" });
  await fails(() => guestCall.guestToken(auth, call.id, id()), 409);
  // Back by itself after a gap: into this call and from the same tab, no other.
  assert.equal((await guestCall.guestJoin(auth, gc, Date.now(), { call: call.id })).call.id, call.id);
  await fails(() => guestCall.guestJoin(auth, id(), Date.now(), { call: call.id }), 409);
  await fails(() => guestCall.guestJoin(auth, gc, Date.now(), { call: id() }), 404);
  // Audio, video and screen – no chat, no pointer.
  await guestCall.guestMedia(auth, call.id, gc, { mic: true, cam: true, screen: false });
  await fails(() => guestCall.guestSignal(auth, call.id, gc, { kind: "chat", text: "hi" }), 403);
  await fails(() => guestCall.guestSignal(auth, call.id, gc, { kind: "pointer", screen: mara.id, x: 0.5, y: 0.5 }), 403);
  // The link reaches nothing else: not another call, not the page, no account.
  const other = await newPage("Elsewhere");
  const bc = id();
  const second = await store.joinCall(ben, { kind: "page", id: other }, bc);
  assert.equal(await guestCall.guestKeepalive(auth, second.call.id, gc), false);
  await fails(() => guestCall.guestSignal(auth, second.call.id, gc, { kind: "offer", to: ben.id, sdp: "v=0" }), 409);
  await fails(() => guestCall.guestMedia(auth, second.call.id, gc, { mic: true, cam: false, screen: false }), 409);
  assert.equal(await one("SELECT 1 FROM users WHERE id=?", g.guest), undefined);
  await assert.rejects(() => store.callState({ id: g.guest, name: "Gina", groups: [] } as unknown as Identity, { kind: "page", id: page }));
  // A forged token for another link (wrong nonce) is refused.
  const linkRow = (await one<{ id: string }>("SELECT id FROM call_guest_links WHERE call_id=?", call.id))!;
  await fails(() => guests.guestLanding(signToken({ scope: "call", meeting: linkRow.id, attendee: null, nonce: "y".repeat(22), expires: Date.now() + 60_000 })), 404);
  await store.leaveCall(ben, second.call.id, bc);
  // The call ends: the guest hears it, the link and its guests are gone.
  const heard: { type?: string }[] = [];
  const stop = watchCall(call.id, g.guest, gc, (chunk) => {
    for (const line of chunk.split("\n")) if (line.startsWith("data: ")) heard.push(JSON.parse(line.slice(6)));
  });
  await store.leaveCall(mara, call.id, mc);
  stop();
  assert.ok(heard.some((e) => e.type === "ended"));
  assert.equal(await one("SELECT 1 FROM call_guest_links WHERE call_id=?", call.id), undefined);
  assert.equal(await one("SELECT 1 FROM sched_guests WHERE id=?", g.guest), undefined);
  await fails(() => guests.guestLanding(token), 404);
  await fails(() => guests.knock(token, "Late", "addr-2"), 404);
  // A new call on the same page has no link until a moderator makes one.
  const again = await store.joinCall(mara, { kind: "page", id: page }, id());
  assert.equal((await links.callGuestLink(mara, again.call.id)).url, null);
  await fails(() => guests.guestLanding(token), 404);
});

test("revoking sends every guest out; refusing and the waiting room's limits", async () => {
  const page = await newPage("Review");
  const mc = id();
  const { call } = await store.joinCall(mara, { kind: "page", id: page }, mc);
  const token = tokenOf((await links.setCallGuestLink(mara, call.id, { mode: "on" })).url);
  const a = await guests.knock(token, "Ann", "addr-a");
  const b = await guests.knock(token, "Bob", "addr-b");
  // Refused: out, and the key no longer works.
  await links.admitCallGuest(mara, call.id, b.guest, false);
  await fails(() => guests.guestState(token, b.guest, b.key), 403);
  await fails(() => links.admitCallGuest(vera, call.id, a.guest, true), 409);
  await links.admitCallGuest(mara, call.id, a.guest, true);
  const ac = id();
  await guestCall.guestJoin({ t: token, guest: a.guest, key: a.key }, ac);
  const heard: { type?: string }[] = [];
  const stop = watchCall(call.id, a.guest, ac, (chunk) => {
    for (const line of chunk.split("\n")) if (line.startsWith("data: ")) heard.push(JSON.parse(line.slice(6)));
  });
  // Recording consent works as for meeting guests: a guest joins a
  // recorded call only agreeing.
  const rid = id();
  await run(
    "INSERT INTO call_recordings(id,call_id,workspace_id,context_kind,context_id,kind,status,requested_by,requested_at) VALUES(?,?,?,?,?,'audio','consent',?,?)",
    rid,
    call.id,
    wid,
    "page",
    page,
    mara.id,
    Date.now(),
  );
  const c = await guests.knock(token, "Cleo", "addr-c");
  await links.admitCallGuest(mara, call.id, c.guest, true);
  await fails(() => guestCall.guestJoin({ t: token, guest: c.guest, key: c.key }, id()), 428);
  await guestCall.guestJoin({ t: token, guest: c.guest, key: c.key }, id(), Date.now(), { consent: true });
  assert.ok(await one("SELECT 1 FROM call_guest_consents WHERE recording_id=? AND guest_id=? AND agreed=1", rid, c.guest));
  await run("UPDATE call_recordings SET status='declined' WHERE id=?", rid);
  // Revoked: the guests in the call hear it and are gone, the link with them.
  const off = await links.setCallGuestLink(mara, call.id, { mode: "off" });
  stop();
  assert.equal(off.url, null);
  assert.ok(heard.some((e) => e.type === "revoked"));
  assert.equal(await guestCall.guestKeepalive({ t: token, guest: a.guest, key: a.key }, call.id, ac), false);
  await fails(() => guests.guestLanding(token), 404);
  assert.equal((await store.callViewOf(call.id))!.people.filter((p) => p.guest).length, 0);
  // A new link is another link: the old one stays dead.
  const fresh = tokenOf((await links.setCallGuestLink(mara, call.id, { mode: "on" })).url);
  assert.notEqual(fresh, token);
  await fails(() => guests.guestLanding(token), 404);
  // The waiting room's limit per address.
  for (let i = 0; i < guests.GUEST_LIMITS.perAddress; i++) await guests.knock(fresh, `G${i}`, "addr-many");
  await fails(() => guests.knock(fresh, "One more", "addr-many"), 429);
  await store.leaveCall(mara, call.id, mc);
});

test("a meeting's call keeps the meeting's own guest link", async () => {
  const start = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 16);
  const m = (await command(mara, { action: "scheduling.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Planned", start, timeZone: "Europe/Berlin", duration: 30 })) as { id: string };
  const mc = id();
  const { call } = await store.joinCall(mara, { kind: "meeting", id: m.id }, mc);
  await fails(() => links.setCallGuestLink(mara, call.id, { mode: "on" }), 409);
  // The meetings page's list: who takes part, and that its call runs.
  const { listMeetings } = await import("../lib/scheduling/meetings");
  const range = { workspaceId: wid, from: Date.now() - 86_400_000, to: Date.now() + 28 * 86_400_000 };
  const listed = (await listMeetings(mara, range)).meetings.find((i) => i.id === m.id)!;
  assert.deepEqual([listed.people, listed.call], [1, true]);
  await store.leaveCall(mara, call.id, mc);
  assert.equal((await listMeetings(mara, range)).meetings.find((i) => i.id === m.id)!.call, false);
});

test("schema 184 copies sched_guests without losing guests or their recording answers", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { migrateCallGuestLinks } = await import("../lib/db");
  const d = new DatabaseSync(":memory:");
  d.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE workspaces(id TEXT PRIMARY KEY); CREATE TABLE users(id TEXT PRIMARY KEY); CREATE TABLE calls(id TEXT PRIMARY KEY);
    CREATE TABLE sched_meetings(id TEXT PRIMARY KEY); CREATE TABLE call_recordings(id TEXT PRIMARY KEY);
    CREATE TABLE sched_guests(id TEXT PRIMARY KEY,meeting_id TEXT NOT NULL REFERENCES sched_meetings(id) ON DELETE CASCADE,name TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'waiting',client_id TEXT,call_id TEXT,media TEXT,created_at INTEGER NOT NULL,seen_at INTEGER NOT NULL);
    CREATE TABLE call_guest_consents(recording_id TEXT NOT NULL REFERENCES call_recordings(id) ON DELETE CASCADE,guest_id TEXT NOT NULL REFERENCES sched_guests(id) ON DELETE CASCADE,agreed INTEGER NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(recording_id,guest_id));
    INSERT INTO sched_meetings VALUES('m'); INSERT INTO call_recordings VALUES('r');
    INSERT INTO sched_guests(id,meeting_id,name,state,created_at,seen_at) VALUES('g','m','Gina','incall',1,2);
    INSERT INTO call_guest_consents VALUES('r','g',1,3);`);
  migrateCallGuestLinks(d);
  migrateCallGuestLinks(d);
  assert.deepEqual({ ...(d.prepare("SELECT id,meeting_id,link_id,name FROM sched_guests").get() as object) }, { id: "g", meeting_id: "m", link_id: null, name: "Gina" });
  assert.deepEqual({ ...(d.prepare("SELECT guest_id,agreed FROM call_guest_consents").get() as object) }, { guest_id: "g", agreed: 1 });
  // A call's guest has no meeting and goes with the link – the link with the call.
  d.exec(`INSERT INTO workspaces VALUES('w'); INSERT INTO calls VALUES('c');
    INSERT INTO call_guest_links(id,call_id,workspace_id,nonce,created_at) VALUES('l','c','w','n',1);
    INSERT INTO sched_guests(id,link_id,name,created_at,seen_at) VALUES('h','l','Hans',1,1);
    DELETE FROM calls WHERE id='c';`);
  assert.equal(Number((d.prepare("SELECT COUNT(*) n FROM sched_guests WHERE id='h'").get() as { n: number }).n), 0);
  assert.equal(Number((d.prepare("SELECT COUNT(*) n FROM call_guest_links").get() as { n: number }).n), 0);
  d.close();
});

test("only the server's own no sends a guest away, a restart or a full network does not", async () => {
  const real = globalThis.fetch;
  const says = async (answer: () => Response) => {
    globalThis.fetch = async () => answer();
    return sentAway(
      await ask("/api/meet/guest/wait").then(
        () => assert.fail("no error"),
        (e: unknown) => e,
      ),
    );
  };
  const own = (status: number) => () => Response.json({ error: "Nein." }, { status });
  const page = (status: number) => () => new Response("<h1>Bad gateway</h1>", { status, headers: { "Content-Type": "text/html" } });
  try {
    assert.equal(await says(own(403)), "refused");
    assert.equal(await says(own(404)), "ended");
    for (const status of [429, 500, 503]) assert.equal(await says(own(status)), null, String(status));
    for (const status of [403, 404, 502, 503]) assert.equal(await says(page(status)), null, `a proxy's ${status}`);
    assert.equal(
      await says(() => {
        throw new TypeError("Failed to fetch");
      }),
      null,
    );
    globalThis.fetch = async () => Response.json({ state: "waiting" });
    assert.deepEqual(await ask("/api/meet/guest/wait"), { state: "waiting" });
  } finally {
    globalThis.fetch = real;
  }
});

test("a tab that comes back asks the server itself: only its call, and a token of its own", async () => {
  const { POST: calls } = await import("../app/api/calls/[...path]/handler");
  const { POST: meet } = await import("../app/api/meet/[...path]/handler");
  const session = id();
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(session).digest("hex"), ben.id, "[]", Date.now() + 3600_000);
  const send = async (post: (req: Request, context: { params: Promise<{ path: string[] }> }) => Promise<Response>, area: string, path: string, body: object) => {
    const answer = await post(new Request(`https://flowplan.example.test/api/${area}/${path}`, { method: "POST", headers: { origin: "https://flowplan.example.test", "content-type": "application/json", cookie: `flowplan_session=${session}` }, body: JSON.stringify(body) }), {
      params: Promise.resolve({ path: path.split("/") }),
    });
    return { status: answer.status, body: (await answer.json()) as { error?: string; kind?: string; call?: { id: string } } };
  };
  const page = await newPage("Back again");
  const mc = id(),
    bc = id(),
    gc = id();
  const { call } = await store.joinCall(mara, { kind: "page", id: page }, mc);
  const token = tokenOf((await links.setCallGuestLink(mara, call.id, { mode: "on" })).url);
  const g = await guests.knock(token, "Gina", "addr-3");
  await links.admitCallGuest(mara, call.id, g.guest, true);
  const guest = { t: token, guest: g.guest, key: g.key, client: gc };
  assert.equal((await send(meet, "meet", "guest/call/join", guest)).body.call!.id, call.id);
  assert.deepEqual(await send(meet, "meet", "guest/call/token", { ...guest, call: call.id }), { status: 200, body: { kind: "mesh" } });
  assert.equal((await send(meet, "meet", "guest/call/token", { ...guest, client: id(), call: call.id })).status, 409);
  assert.equal((await send(meet, "meet", "guest/call/join", { ...guest, call: id() })).status, 404);
  const back = { kind: "page", id: page, client: bc, call: call.id };
  assert.equal((await send(calls, "calls", "join", back)).body.call!.id, call.id);
  await store.leaveCall(ben, call.id, bc);
  await store.leaveCall(mara, call.id, mc);
  // Over: coming back starts no call.
  assert.equal((await send(calls, "calls", "join", back)).status, 404);
  assert.equal(await one("SELECT 1 FROM calls WHERE context_id=?", page), undefined);
});
