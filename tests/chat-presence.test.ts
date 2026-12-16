// Presence and status in the chat (#951, modules/chat/chat-presence.ts): online,
// away and in a call derived from the live channel and the chat's activity,
// shown only to full members of the same workspace and only as a state; a
// custom status with an end; do not disturb and quiet hours silence push
// and ringing while the inbox still collects; "in a meeting" from the
// calendar (#953).
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { isZodRejection, rejectionStatus } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-chat-presence-"));
const { id, one, run, SCHEMA_VERSION } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const presence = await import("../modules/chat/chat-presence");
const { watchWorkspace } = await import("../modules/app-shell/watch-workspace");
const { localizedMessage } = await import("../modules/i18n/i18n-errors");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const act = async <Input extends { action: string }>(as: Identity, input: Input) => await api.command(as, input);
const status = async <T>(fn: () => T) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return rejectionStatus(e) ?? (isZodRejection(e) ? 400 : "Missing rejection status");
  }
};
const olga = await account("Olga"),
  ed = await account("Ed"),
  gus = await account("Gus"),
  far = await account("Fara");
const wid = await createWorkspace(olga.id, "Firma");
const other = await createWorkspace(far.id, "Anderswo");
await run("INSERT INTO members VALUES(?,?,?)", wid, ed.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, gus.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);

test("schema 172: user_status and chat_messages.call_id", async () => {
  assert.ok(SCHEMA_VERSION >= 172);
  assert.ok(await one("SELECT 1 FROM user_status WHERE 1=0 UNION SELECT 1"));
  assert.ok((await (await import("../modules/platform/db")).tableColumns("chat_messages")).includes("call_id"));
});

test("the rule: online while active with a live tab, away when idle or recently, offline later", () => {
  const now = 10_000_000;
  const { presenceState, ACTIVE_MS, RECENT_MS, LIVE_MS } = presence;
  assert.equal(presenceState(undefined, 0, now), "offline");
  assert.equal(presenceState(undefined, 1, now), "away");
  assert.equal(presenceState({ live: now, active: now - 1000 }, 1, now), "online");
  assert.equal(presenceState({ live: now, active: now - ACTIVE_MS - 1 }, 1, now), "away");
  // The tab closed a moment ago: still away ("recently"), later offline.
  assert.equal(presenceState({ live: now - LIVE_MS - 1, active: now - ACTIVE_MS - 1 }, 0, now), "away");
  assert.equal(presenceState({ live: now - RECENT_MS - 1, active: now - RECENT_MS - 1 }, 0, now), "offline");
});

test("quiet hours: in the person's time zone, across midnight", () => {
  const { inQuietHours, localMinutes } = presence;
  // 2026-12-07 22:30 UTC = 23:30 in Berlin.
  const at = Date.UTC(2026, 11, 7, 22, 30);
  assert.equal(localMinutes(at, "Europe/Berlin"), 23 * 60 + 30);
  assert.equal(inQuietHours(22 * 60, 7 * 60, "Europe/Berlin", at), true);
  assert.equal(inQuietHours(22 * 60, 7 * 60, "UTC", at), true);
  assert.equal(inQuietHours(8 * 60, 18 * 60, "Europe/Berlin", at), false);
  assert.equal(inQuietHours(23 * 60 + 45, 7 * 60, "Europe/Berlin", at), false);
  assert.equal(inQuietHours(null, null, null, at), false);
  // An unknown zone counts as UTC.
  assert.equal(localMinutes(at, "Nowhere/Land"), 22 * 60 + 30);
});

test("presence: only full members of the same workspace, only the state", async () => {
  presence.resetPresence();
  // Ed has the workspace open and works in the chat; Fara elsewhere.
  const stop = watchWorkspace(ed, wid, () => {});
  presence.noteActive(ed.id);
  const stopFar = watchWorkspace(far, other, () => {});
  const seen = (await presence.workspacePresence(olga, wid)).people;
  assert.deepEqual(seen[ed.id], { state: "online" });
  // Fara is in no workspace of Olga's: not listed – also not when asked by id.
  assert.equal(seen[far.id], undefined);
  // Guests and outsiders see nothing.
  assert.equal(await status(() => presence.workspacePresence(gus, wid)), 403);
  assert.equal(await status(() => presence.workspacePresence(far, wid)), 403);
  // Nothing but the state: no times, no places.
  assert.deepEqual(Object.keys(seen[ed.id]).sort(), ["state"]);
  stop();
  stopFar();
  // Tab gone: away for a while (a reload keeps one online meanwhile).
  assert.equal((await presence.workspacePresence(olga, wid, {}, Date.now() + presence.LIVE_MS + 1000)).people[ed.id].state, "away");
  // In a call of the workspace.
  const callId = id();
  await run("INSERT INTO calls(id,workspace_id,context_kind,context_id,started_by,started_at) VALUES(?,?,?,?,?,?)", callId, wid, "page", id(), ed.id, Date.now());
  await run("INSERT INTO call_members(call_id,user_id,client_id,joined_at,seen_at) VALUES(?,?,?,?,?)", callId, ed.id, id(), Date.now(), Date.now());
  assert.equal((await presence.workspacePresence(olga, wid)).people[ed.id].call, true);
  await run("DELETE FROM calls WHERE id=?", callId);
  // Asking with active=1 marks the asker active.
  await presence.workspacePresence(olga, wid, { active: true });
  assert.equal(presence.presenceOf(olga.id), "away");
  const stopOlga = watchWorkspace(olga, wid, () => {});
  assert.equal(presence.presenceOf(olga.id), "online");
  stopOlga();
});

test("any use of a workspace tab marks one active (#1103): POST /api/chat/presence", async () => {
  presence.resetPresence();
  // Ed has the workspace open but works in a document: the chat's list is
  // not on screen, his tab says it is in use – online for Olga.
  const stop = watchWorkspace(ed, wid, () => {});
  const later = Date.now() + presence.ACTIVE_MS + 1000;
  assert.equal((await presence.workspacePresence(olga, wid, {}, later)).people[ed.id].state, "away");
  await presence.workspaceActive(ed, wid, later);
  assert.equal((await presence.workspacePresence(olga, wid, {}, later)).people[ed.id].state, "online");
  // Only full members of the workspace; API tokens are never "active".
  assert.equal(await status(() => presence.workspaceActive(gus, wid)), 403);
  assert.equal(await status(() => presence.workspaceActive(far, wid)), 403);
  assert.equal(await status(() => presence.workspaceActive(ed, "nope")), 400);
  presence.resetPresence();
  const token = { ...ed, apiScope: "write" } satisfies Identity;
  await presence.workspaceActive(token, wid);
  assert.equal(presence.presenceOf(ed.id), "offline");
  stop();
  // Through the route: same origin only, no answer, nothing about the others.
  const { POST } = await import("../app/api/chat/[...path]/handler");
  const context = { params: Promise.resolve({ path: ["presence"] }) };
  const foreign = await POST(new Request(`http://localhost:3000/api/chat/presence?workspace=${wid}`, { method: "POST", headers: { origin: "https://evil.example" } }), context);
  assert.equal(foreign.status, 403);
});

test("custom status, do not disturb, quiet hours: own commands, shown to the workspace", async () => {
  const now = Date.now();
  const set = z.object({ text: z.string() }).parse(await act(ed, { action: "chat.status", emoji: "🌴", text: "Im Urlaub", expiresAt: now + 3_600_000 }));
  assert.equal(set.text, "Im Urlaub");
  assert.deepEqual((await presence.workspacePresence(olga, wid)).people[ed.id].status, { emoji: "🌴", text: "Im Urlaub" });
  // Expired: gone.
  assert.equal((await presence.workspacePresence(olga, wid, {}, now + 7_200_000)).people[ed.id]?.status, undefined);
  assert.equal(await status(() => act(ed, { action: "chat.status", emoji: "abc" })), 400);
  assert.equal(await status(() => act(ed, { action: "chat.status", text: "x", expiresAt: now - 1 })), 400);
  assert.equal(await status(() => act(ed, { action: "chat.status", text: "<b>" })), 400);
  // Do not disturb.
  await act(ed, { action: "chat.dnd", until: now + 3_600_000 });
  assert.equal(await presence.silencedNow(ed.id), true);
  assert.equal((await presence.workspacePresence(olga, wid)).people[ed.id].dnd, true);
  // The upsert changes only its own columns: the status stays.
  assert.deepEqual((await presence.workspacePresence(olga, wid)).people[ed.id].status, { emoji: "🌴", text: "Im Urlaub" });
  await act(ed, { action: "chat.dnd", until: null });
  assert.equal(await presence.silencedNow(ed.id), false);
  // Quiet hours: the whole day but a minute.
  const m = presence.localMinutes(now, "UTC");
  await act(ed, { action: "chat.quiet", quiet: { from: (m + 1) % 1440, to: m, timeZone: "UTC" } });
  assert.equal(await presence.silencedNow(ed.id, now), false);
  assert.equal(await presence.silencedNow(ed.id, now + 120_000), true);
  assert.equal(await status(() => act(ed, { action: "chat.quiet", quiet: { from: 60, to: 60, timeZone: "UTC" } })), 400);
  assert.equal(await status(() => act(ed, { action: "chat.quiet", quiet: { from: 60, to: 120, timeZone: "Mars/Base" } })), 400);
  const own = await presence.ownStatus(ed.id, now + 120_000);
  assert.equal(own.silenced, true);
  assert.deepEqual(own.quiet, { from: (m + 1) % 1440, to: m, timeZone: "UTC" });
  await act(ed, { action: "chat.quiet", quiet: null });
  await act(ed, { action: "chat.status", emoji: null, text: null });
  assert.equal((await presence.ownStatus(ed.id)).text, null);
  // Merges and deletions know the table.
  const { USER_REFERENCES } = await import("../modules/auth/account-merge");
  assert.equal(USER_REFERENCES["user_status.user_id"], "drop");
  for (const text of ["Wähle ein Ende zwischen jetzt und einem Jahr.", "Beginn und Ende der Ruhezeit sind gleich.", "Ungültige Zeitzone."]) assert.notEqual(localizedMessage(text, "en"), text);
});

test("do not disturb silences push; the inbox keeps the notification", async () => {
  const { flushPushQueue } = await import("../modules/notifications/push");
  const session = id();
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,'[]',?)", session, ed.id, Date.now() + 3_600_000);
  const sub = id();
  await run("INSERT INTO push_subscriptions(id,user_id,endpoint,p256dh,auth,session_token) VALUES(?,?,?,?,?,?)", sub, ed.id, "https://push.example.test/x", "p", "a", session);
  await act(ed, { action: "chat.dnd", until: Date.now() + 3_600_000 });
  const notification = id();
  await run("INSERT INTO notifications(id,user_id,body,kind) VALUES(?,?,?,?)", notification, ed.id, "Hallo", "mention");
  assert.ok(await one("SELECT 1 x FROM push_deliveries WHERE notification_id=?", notification));
  let sent = 0;
  await flushPushQueue(async () => {
    sent++;
    return {};
  });
  assert.equal(sent, 0);
  assert.equal(await one("SELECT 1 x FROM push_deliveries WHERE notification_id=?", notification), undefined);
  assert.ok(await one("SELECT 1 x FROM notifications WHERE id=?", notification), "still in the inbox");
  await act(ed, { action: "chat.dnd", until: null });
});

test("the organiser of a running meeting of the workspace (#953) shows as in a meeting", async () => {
  const start = Date.now() - 10 * 60_000;
  const meetingId = id();
  await run(
    "INSERT INTO sched_meetings(id,workspace_id,organizer_id,title,start_local,time_zone,duration_min,starts_at,ends_at,uid,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    meetingId,
    wid,
    olga.id,
    "Standup",
    new Date(start).toISOString().slice(0, 16),
    "UTC",
    60,
    start,
    start + 60 * 60_000,
    meetingId,
    start,
    start,
  );
  assert.equal((await presence.workspacePresence(ed, wid)).people[olga.id].meeting, true);
  await run("UPDATE sched_meetings SET status='cancelled' WHERE id=?", meetingId);
  assert.equal((await presence.workspacePresence(ed, wid)).people[olga.id]?.meeting, undefined);
});
