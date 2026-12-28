// A meeting's call that runs past the planned end (#1126): the meetings
// list keeps the meeting – with `callRunning` on the occurrence the call
// belongs to – while people are in the call, only for those who may see the
// meeting; and the person's calls on their other devices (GET
// /api/calls/mine, modules/calls/store.ts myCalls) hold only their own calls.
import { readFileSync } from "node:fs";
import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-meeting-call-running-"));
process.env.APP_URL = "https://flowplan.example.test";
const { id, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { setWorkspaceModules } = await import("../modules/feature-modules/workspace-modules");
const store = await import("../modules/calls/store");
const { listMeetings, callOccurrence } = await import("../modules/calls/meetings");
const { otherDeviceCall } = await import("../modules/calls/other-device");
const { meetingListed, meetingLive } = await import("../modules/shared/sidebar-month");
const { meetingStatus } = await import("../modules/chat/sidebar-tabs");

const MIN = 60_000,
  DAY = 86_400_000;
async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.com`);
  return { id: uid, name, email: `${uid}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}

const mara = await user("Mara"),
  ben = await user("Ben"),
  olga = await user("Olga"),
  wid = await createWorkspace(mara.id, "Meetings"),
  boot = await bootstrap(mara, wid);
// Ben is invited; Olga is a member who is not (a viewer: she does not moderate).
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, olga.id, "viewer");
await setWorkspaceModules(mara, { workspaceId: wid, turnOn: ["calls", "scheduling"] });

// A meeting (UTC) that began `ago` ms before now and lasted 30 minutes.
async function pastMeeting(title: string, ago: number) {
  const start = new Date(Date.now() + 2 * DAY).toISOString().slice(0, 16);
  const m = createdResult(await command(mara, { action: "scheduling.create", workspaceId: wid, spaceId: boot.spaces[0].id, title, start, timeZone: "UTC", duration: 30, members: [ben.id] }));
  const startsAt = Math.floor((Date.now() - ago) / MIN) * MIN;
  await run("UPDATE sched_meetings SET start_local=?,starts_at=?,ends_at=? WHERE id=?", new Date(startsAt).toISOString().slice(0, 16), startsAt, startsAt + 30 * MIN, m.id);
  return { id: m.id, startsAt };
}
const range = () => {
  const from = Date.now() - 10 * MIN;
  return { workspaceId: wid, from, to: from + 7 * DAY };
};

test("an appointment on site shows no guest link or waiting room, unless a call runs or a link exists", () => {
  const view = readFileSync(new URL("../modules/scheduling/ui/meeting-view.tsx", import.meta.url), "utf8");
  assert.match(view, /const guestsShown = m\.guestLinks && \(!place \|\| !!m\.callRunning \|\| !!m\.guest\);/);
  assert.match(view, /m\.me\.moderator && guestsShown && <WaitingBanner/);
});

test("a meeting past its end stays listed with callRunning while its call runs – one without a call does not", async () => {
  const running = await pastMeeting("Overrun", 90 * MIN);
  const quiet = await pastMeeting("Ended", 90 * MIN);
  const client = id();
  const { call } = await store.joinCall(ben, { kind: "meeting", id: running.id }, client);
  for (const who of [mara, ben]) {
    const listed = (await listMeetings(who, range())).meetings;
    const item = listed.find((i) => i.id === running.id);
    assert.ok(item, "the running call keeps the meeting listed");
    assert.equal(item.callRunning, true);
    assert.equal(item.call, true);
    assert.equal(item.start, running.startsAt);
    assert.ok(item.end < Date.now(), "past its planned end");
    assert.equal(meetingListed(item, Date.now()), true);
    assert.equal(meetingLive(item, Date.now()), true, "Beitreten");
    assert.equal(meetingStatus([item], Date.now()), "live");
    assert.equal(listed.find((i) => i.id === quiet.id), undefined, "ended, no call: not listed");
  }
  // Olga may not see the meeting: nothing of it, call or not.
  assert.equal((await listMeetings(olga, range())).meetings.length, 0);
  // Once everyone left, the meeting is gone from the list.
  await store.leaveCall(ben, call.id, client);
  assert.equal((await listMeetings(mara, range())).meetings.find((i) => i.id === running.id), undefined);
});

test("a call whose people dropped out (stale) does not keep a meeting listed", async () => {
  const m = await pastMeeting("Stale", 2 * 60 * MIN);
  const client = id();
  const { call } = await store.joinCall(mara, { kind: "meeting", id: m.id }, client);
  await run("UPDATE call_members SET seen_at=? WHERE call_id=?", Date.now() - store.STALE_MS - 1000, call.id);
  assert.equal((await listMeetings(mara, range())).meetings.find((i) => i.id === m.id), undefined);
  await run("DELETE FROM calls WHERE id=?", call.id);
});

test("a series' running call marks only the occurrence it belongs to", async () => {
  const now = Date.UTC(2026, 11, 14, 10, 50);
  const time = { start_local: "2026-12-01T10:00", time_zone: "UTC", duration_min: 30, rrule: { freq: "daily" as const, interval: 1 } };
  // 20 minutes past today's end: today's occurrence.
  assert.equal(callOccurrence(time, now), Date.UTC(2026, 11, 14, 10, 0));
  // During it, too, and when the call started ten minutes early.
  assert.equal(callOccurrence(time, Date.UTC(2026, 11, 14, 10, 10)), Date.UTC(2026, 11, 14, 10, 0));
  assert.equal(callOccurrence(time, Date.UTC(2026, 11, 15, 9, 50)), Date.UTC(2026, 11, 15, 10, 0));
  // A single meeting: its only occurrence.
  const single = { ...time, start_local: "2026-12-14T10:00", rrule: null };
  assert.equal(callOccurrence(single, Date.UTC(2026, 11, 14, 13, 0)), Date.UTC(2026, 11, 14, 10, 0));
  // Other occurrences of a running series are not "Läuft".
  assert.equal(meetingLive({ status: "scheduled", start: now + DAY, end: now + DAY + 30 * MIN, call: true, callRunning: false }, now), false);
  assert.equal(meetingListed({ status: "scheduled", start: now - DAY, end: now - DAY + 30 * MIN, call: true, callRunning: false }, now), false);
});

test("the calls on other devices are only the person's own, in contexts they still may see", async () => {
  const m = await pastMeeting("Standup", 10 * MIN);
  const page = createdResult(await command(mara, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Board", kind: "whiteboard" })).id;
  const mc = id(),
    bc = id(),
    pc = id();
  const meetingCall = (await store.joinCall(ben, { kind: "meeting", id: m.id }, bc)).call;
  const pageCall = (await store.joinCall(mara, { kind: "page", id: page }, pc)).call;
  // Mara is in the page's call only; Ben's meeting call is not hers.
  const maras = await store.myCalls(mara, wid);
  assert.deepEqual(
    maras.map((c) => [c.call, c.key, c.title]),
    [[pageCall.id, `page:${page}`, "Board"]],
  );
  // Ben: the meeting's call, with its title.
  const bens = await store.myCalls(ben, wid);
  assert.deepEqual(
    bens.map((c) => [c.call, c.key, c.title]),
    [[meetingCall.id, `meeting:${m.id}`, "Standup"]],
  );
  // Olga is in no call: nothing – also not the calls she cannot see.
  assert.deepEqual(await store.myCalls(olga, wid), []);
  // Mara joins the meeting's call too: both now, newest first.
  await store.joinCall(mara, { kind: "meeting", id: m.id }, mc);
  assert.deepEqual((await store.myCalls(mara, wid)).map((c) => c.call).sort(), [meetingCall.id, pageCall.id].sort());
  // Ben loses the meeting (declines – he does not moderate it as a viewer)
  // while still in its call: it is not listed for him.
  await run("UPDATE members SET role='viewer' WHERE workspace_id=? AND user_id=?", wid, ben.id);
  await run("UPDATE sched_attendees SET response='declined' WHERE meeting_id=? AND user_id=?", m.id, ben.id);
  assert.deepEqual(await store.myCalls(ben, wid), []);
  // A token never gets any, nor a workspace guest; an unknown workspace: nothing.
  assert.deepEqual(await store.myCalls({ ...mara, apiScope: "read" } satisfies Identity, wid), []);
  assert.deepEqual(await store.myCalls(mara, id()), []);
  await store.leaveCall(mara, pageCall.id, pc);
  await store.leaveCall(mara, meetingCall.id, mc);
  await run("DELETE FROM calls WHERE id=?", meetingCall.id);
});

test("the bar leaves out this tab's own call, calls handed to the app here and dismissed ones", () => {
  const calls = [
    { call: "c1", key: "page:a", startedAt: 100 },
    { call: "c2", key: "meeting:b", startedAt: 50 },
  ];
  assert.equal(otherDeviceCall(calls, null, new Set())?.call, "c1");
  assert.equal(otherDeviceCall(calls, "page:a", new Set())?.call, "c2", "this tab is in c1");
  assert.equal(otherDeviceCall(calls, null, new Set(["c1"]))?.call, "c2", "dismissed");
  assert.equal(otherDeviceCall(calls, null, new Set(), (k) => (k === "page:a" ? 200 : null))?.call, "c2", "handed to the app after it started");
  assert.equal(otherDeviceCall(calls, null, new Set(), (k) => (k === "page:a" ? 10 : null))?.call, "c1", "a newer call than the one handed over");
  assert.equal(otherDeviceCall(calls, null, new Set(), undefined, "page:a")?.call, "c2", "just left here");
  assert.equal(otherDeviceCall(calls, "page:a", new Set(["c2"])), null);
});
