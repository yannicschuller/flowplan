// Scheduled meetings (#953, lib/scheduling/) with the database: the feature
// switches, who sees a meeting, invitations by e-mail with their calendar
// files (SMTP replaced by a local sender – never the network), answers by
// signed link, series with their minutes pages, the poll, free/busy
// without titles and with the opt-out, guest links with their waiting room
// and what a guest may (not) do, action items, the presence status.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-scheduling-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_FROM = "Flowplan <flowplan@example.test>";
const { id, run, one, all } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { setMailSender } = await import("../lib/mail");
const { mailsSent } = await import("./helpers/mail-queue");
const meetings = await import("../lib/scheduling/meetings");
const { publicInvitation, publicRespond, publicVote } = await import("../lib/scheduling/public");
const guests = await import("../lib/scheduling/guests");
const guestCall = await import("../lib/scheduling/guest-call");
const { freeBusy } = await import("../lib/scheduling/freebusy");
const { schedulingDueRound } = await import("../lib/scheduling/reminders");
const { notificationUrl } = await import("../lib/page-location");
const { signToken, readToken } = await import("../lib/scheduling/tokens");
const callStore = await import("../lib/calls/store");
const { watchCall } = await import("../lib/calls/hub");

type Mail = { to: string; subject: string; text: string; html: string; icalEvent?: { method: string; content: string } };
const sent: Mail[] = [];
setMailSender(async (m) => void sent.push(m as Mail));
async function mails() {
  await mailsSent();
  // A command sends its mails in the background as well: one that run has
  // claimed is not in `sent` yet, and would turn up in the next test.
  for (let i = 0; i < 200 && (await one("SELECT id FROM mail_queue WHERE sent_at IS NULL LIMIT 1")); i++) await new Promise((done) => setTimeout(done, 10));
  return sent.splice(0);
}

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.com`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const fails = async (fn: () => unknown, status: number) =>
  assert.rejects(async () => fn(), (e: { status?: number; name?: string }) => e.status === status || (status === 400 && e.name === "ZodError"));
const act = async (who: Identity, body: Record<string, unknown>): Promise<any> => await command(who, body);

const anna = await user("Anna"),
  ben = await user("Ben"),
  cleo = await user("Cleo"),
  gus = await user("Gus"),
  olaf = await user("Olaf");
const wid = await createWorkspace(anna.id, "Team");
const otherWid = await createWorkspace(olaf.id, "Elsewhere");
const space = (await bootstrap(anna, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, cleo.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, gus.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);
const zone = "Europe/Berlin";
const DAY = 86_400_000;
const future = (days: number, time = "10:00") => {
  const d = new Date(Date.now() + days * DAY);
  return `${d.toISOString().slice(0, 10)}T${time}`;
};

test("off until switched on: no meeting before the owners turn \"scheduling\" on", async () => {
  await fails(() => act(anna, { action: "scheduling.create", workspaceId: wid, title: "X", start: future(3), timeZone: zone, duration: 30 }), 403);
  await act(anna, { action: "workspace.modules", workspaceId: wid, turnOn: ["scheduling", "calls"] });
  const created = await act(anna, { action: "scheduling.create", workspaceId: wid, title: "Probe", start: future(3), timeZone: zone, duration: 30 });
  assert.equal(created.title, "Probe");
  assert.equal(created.guestLinks, false, "guest links have their own switch");
  await act(anna, { action: "scheduling.cancel", meetingId: created.id });
});

let meetingId = "";
let externalToken = "";
test("create: members and an address invited, minutes page from the template, mails with REQUEST", async () => {
  await mails(); // what earlier tests queued goes first
  const m = await act(anna, {
    action: "scheduling.create",
    workspaceId: wid,
    spaceId: space,
    title: "Quarterly planning",
    agenda: "Numbers\n- Hiring",
    start: future(5),
    timeZone: zone,
    duration: 60,
    members: [ben.id],
    emails: [{ email: "Ext@Example.org", name: "Eve Extern" }],
  });
  meetingId = m.id;
  assert.equal(m.status, "scheduled");
  assert.deepEqual(m.attendees.map((a: any) => [a.name, a.external, a.response]), [["Ben", false, "needs"], ["Eve Extern", true, "needs"]]);
  assert.equal(m.attendees[1].email, "ext@example.org", "the organiser sees the address");
  // The minutes page: in the space, from the template, linked both ways.
  const page = await one<{ title: string; space_id: string }>("SELECT title,space_id FROM pages WHERE id=?", m.pageId);
  assert.equal(page?.title, "Quarterly planning");
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", m.pageId))!.html;
  assert.match(html, new RegExp(`href="/#meeting/${m.id}"`));
  assert.match(html, /<h2>Agenda<\/h2><ol><li><p>Numbers<\/p><\/li><li><p>Hiring<\/p><\/li><\/ol>/);
  assert.match(html, /data-type="taskList"/);
  // Ben: a notification and a mail with the calendar file; Eve: a mail
  // with the answer link, no account.
  const note = await one<{ kind: string; subtype: string; link: string }>("SELECT kind,subtype,link FROM notifications WHERE user_id=? AND kind='meeting'", ben.id);
  assert.deepEqual(note, { kind: "meeting", subtype: "meeting_invite", link: `#meeting/${m.id}` });
  // "Zum Meeting" in the inbox leads to the meeting (it went nowhere before).
  assert.equal(notificationUrl({ page_id: null, link: note!.link }), `/#meeting/${m.id}`);
  assert.equal(notificationUrl({ page_id: null, link: "#meeting/not-an-id" }), "/#inbox");
  const out = await mails();
  assert.deepEqual(out.map((x) => x.to).sort(), ["ben@example.com", "ext@example.org"]);
  for (const mail of out) {
    assert.equal(mail.icalEvent?.method, "REQUEST");
    assert.match(mail.icalEvent!.content, new RegExp(`UID:${m.id}@flowplan.example.test`));
    assert.match(mail.icalEvent!.content, /SEQUENCE:0/);
    assert.match(mail.icalEvent!.content, /DTSTART;TZID=Europe\/Berlin:/);
    // Nobody's own address but the recipient's goes out.
    assert.ok(!mail.icalEvent!.content.includes("anna@example.com"));
    assert.match(mail.icalEvent!.content, /ORGANIZER;CN="Anna":mailto:flowplan@example.test/);
  }
  const eve = out.find((x) => x.to === "ext@example.org")!;
  assert.ok(!eve.icalEvent!.content.includes("ben@example.com"), "other attendees are not listed");
  externalToken = /\/meet\/r\/([A-Za-z0-9_.-]+)/.exec(eve.text)![1];
  assert.ok(readToken(externalToken, "respond"));
  assert.match(out.find((x) => x.to === "ben@example.com")!.text, /#meeting\//);
});

test("who sees it: organiser, invited members and moderators – nobody else", async () => {
  assert.equal((await meetings.requireMeeting(ben, meetingId)).access.moderator, true, "Ben may edit the space");
  await fails(() => meetings.requireMeeting(cleo, meetingId), 404);
  await fails(() => meetings.requireMeeting(gus, meetingId), 404);
  await fails(() => meetings.requireMeeting(olaf, meetingId), 404);
  const listed = await meetings.listMeetings(cleo, { workspaceId: wid, from: Date.now(), to: Date.now() + 30 * DAY });
  assert.equal(listed.meetings.length, 0);
  assert.equal((await meetings.listMeetings(ben, { workspaceId: wid, from: Date.now(), to: Date.now() + 30 * DAY })).meetings.length, 1);
  await fails(() => meetings.listMeetings(olaf, { workspaceId: wid, from: Date.now(), to: Date.now() + DAY }), 403);
  // Gus (a workspace guest) cannot be invited either.
  await fails(() => act(anna, { action: "scheduling.update", meetingId, members: [ben.id, gus.id] }), 400);
  await fails(() => act(cleo, { action: "scheduling.update", meetingId, title: "Hijack" }), 404);
});

test("answers: members in the app, addresses by their signed link – POST only, scoped, revocable", async () => {
  const view = await act(ben, { action: "scheduling.respond", meetingId, response: "accepted" });
  assert.equal(view.me.response, "accepted");
  const shown = await publicInvitation(externalToken);
  assert.equal(shown.title, "Quarterly planning");
  assert.equal(shown.response, "needs");
  assert.ok(!JSON.stringify(shown).includes("ben"), "nothing about the other attendees");
  assert.deepEqual(await publicRespond(externalToken, "tentative"), { response: "tentative" });
  await fails(() => publicRespond(externalToken, "maybe-later"), 400);
  // A token of another scope, a changed one, a member's attendee id: refused.
  const m = (await meetings.meetingRow(meetingId))!;
  await fails(() => publicInvitation(signToken({ scope: "guest", meeting: m.id, attendee: null, nonce: "x".repeat(22), expires: Date.now() + DAY })), 404);
  const benRow = (await all<{ id: string; nonce: string }>("SELECT id,nonce FROM sched_attendees WHERE meeting_id=? AND user_id=?", m.id, ben.id))[0];
  await fails(() => publicRespond(signToken({ scope: "respond", meeting: m.id, attendee: benRow.id, nonce: benRow.nonce, expires: Date.now() + DAY }), "declined"), 404);
  await fails(() => publicInvitation(externalToken.slice(0, -3) + "abc"), 404);
});

test("update: a new time asks again with SEQUENCE+1; removing the address cancels and forgets it", async () => {
  await mails(); // what earlier tests queued goes first
  const before = (await meetings.meetingRow(meetingId))!;
  const changed = await act(anna, { action: "scheduling.update", meetingId, start: future(6, "14:00") });
  assert.equal((await meetings.meetingRow(meetingId))!.sequence, before.sequence + 1);
  assert.ok(changed.attendees.every((a: any) => a.response === "needs"), "answers start afresh");
  const out = await mails();
  assert.equal(out.length, 2);
  for (const mail of out) assert.match(mail.icalEvent!.content, new RegExp(`SEQUENCE:${before.sequence + 1}`));
  await act(anna, { action: "scheduling.update", meetingId, emails: [] });
  const cancel = await mails();
  assert.deepEqual(cancel.map((x) => [x.to, x.icalEvent?.method]), [["ext@example.org", "CANCEL"]]);
  assert.equal(await one("SELECT 1 FROM sched_attendees WHERE email IS NOT NULL AND meeting_id=?", meetingId), undefined);
  await fails(() => publicInvitation(externalToken), 404);
});

test("free/busy: only blocks, never titles; the opt-out shows nothing; members only", async () => {
  const from = Date.now();
  const answer = await freeBusy(cleo, { workspaceId: wid, users: [ben.id, anna.id, olaf.id], from, to: from + 14 * DAY, duration: 30, timeZone: zone });
  assert.deepEqual(answer.people.map((p) => p.name).sort(), ["Anna", "Ben"], "not someone of another workspace");
  const benBusy = answer.people.find((p) => p.id === ben.id)!;
  assert.equal(benBusy.shared, true);
  const m = (await meetings.meetingRow(meetingId))!;
  assert.deepEqual(benBusy.busy, [[m.starts_at, m.starts_at + 60 * 60_000]]);
  assert.ok(!JSON.stringify(answer).includes("Quarterly"), "no title leaves");
  assert.ok(answer.slots.length > 0 && answer.slots.every((s) => s + 30 * 60_000 <= m.starts_at || s >= m.starts_at + 3_600_000));
  await act(ben, { action: "scheduling.freebusy", off: true });
  const off = await freeBusy(cleo, { workspaceId: wid, users: [ben.id], from, to: from + 14 * DAY });
  assert.deepEqual(off.people, [{ id: ben.id, name: "Ben", shared: false, busy: [] }]);
  await act(ben, { action: "scheduling.freebusy", off: false });
  await fails(() => freeBusy(gus, { workspaceId: wid, users: [ben.id], from, to: from + DAY }), 403);
  await fails(() => freeBusy(olaf, { workspaceId: wid, users: [ben.id], from, to: from + DAY }), 403);
  await fails(() => freeBusy(anna, { workspaceId: wid, users: [ben.id], from, to: from + 100 * DAY }), 400);
});

test("a series: each occurrence gets its own minutes page; one occurrence cancelled with RECURRENCE-ID", async () => {
  await mails(); // what earlier tests queued goes first
  const s = await act(anna, { action: "scheduling.create", workspaceId: wid, spaceId: space, title: "Standup", start: future(1, "09:00"), timeZone: zone, duration: 15, rule: { freq: "daily", interval: 1, count: 5 }, members: [ben.id] });
  assert.ok(s.rule && s.pageId);
  assert.match((await one<{ title: string }>("SELECT title FROM pages WHERE id=?", s.pageId))!.title, /Standup \(Serie\)|Standup \(series\)/);
  const first = s.next as number;
  const opened = await act(ben, { action: "scheduling.minutes", meetingId: s.id, occurrence: first });
  const page = await one<{ parent_id: string; title: string }>("SELECT parent_id,title FROM pages WHERE id=?", opened.pageId);
  assert.equal(page?.parent_id, s.pageId, "under the series page");
  assert.equal((await act(anna, { action: "scheduling.minutes", meetingId: s.id, occurrence: first })).pageId, opened.pageId, "made once");
  // A time that is no occurrence of the series gets no page.
  assert.equal((await act(anna, { action: "scheduling.minutes", meetingId: s.id, occurrence: first + 60_000 })).pageId, null);
  await mails();
  const second = first + DAY;
  await act(anna, { action: "scheduling.cancel", meetingId: s.id, occurrence: second });
  const out = await mails();
  assert.equal(out.length, 1);
  assert.equal(out[0].icalEvent?.method, "CANCEL");
  assert.match(out[0].icalEvent!.content, /RECURRENCE-ID;TZID=Europe\/Berlin:/);
  const after = (await meetings.meetingRow(s.id))!;
  assert.equal(meetings.ruleOf(after)!.exclude!.length, 1);
  await fails(() => act(anna, { action: "scheduling.cancel", meetingId: s.id, occurrence: second + 1 }), 400);
  // The round makes the running occurrence's page and reminds once.
  await run("UPDATE sched_meetings SET remind_min=10 WHERE id=?", s.id);
  const fired = await schedulingDueRound(first - 5 * 60_000);
  assert.equal(fired, 2, "organiser and Ben");
  assert.equal(await schedulingDueRound(first - 4 * 60_000), 0, "once per occurrence");
  // The status for the chat's presence during the occurrence.
  assert.equal((await meetings.meetingStatusFor(anna.id, first + 60_000))?.status, "meeting");
  assert.equal(await meetings.meetingStatusFor(ben.id, first + 60_000), null, "Ben has not accepted");
  await act(ben, { action: "scheduling.respond", meetingId: s.id, response: "accepted" });
  assert.equal((await meetings.meetingStatusFor(ben.id, first + 60_000))?.until, first + 15 * 60_000);
  assert.equal(await meetings.meetingStatusFor(ben.id, first + 20 * 60_000), null);
  // The chat's presence reads the same through its status source.
  const { inMeetingNow } = await import("../lib/scheduling/presence");
  assert.deepEqual([...(await inMeetingNow(wid, [anna.id, ben.id, cleo.id], first + 60_000))].sort(), [anna.id, ben.id].sort());
  assert.equal((await inMeetingNow(otherWid, [anna.id], first + 60_000)).size, 0, "only meetings of that workspace");
  await act(anna, { action: "scheduling.cancel", meetingId: s.id });
});

test("poll: members and addresses vote, the organiser picks, then the invitations go out", async () => {
  await mails(); // what earlier tests queued goes first
  const p = await act(anna, { action: "scheduling.create", workspaceId: wid, title: "Offsite", start: future(10), timeZone: zone, duration: 120, members: [ben.id], emails: [{ email: "vera@example.org" }], poll: [future(10), future(11), future(12)] });
  assert.equal(p.status, "poll");
  assert.equal(p.poll.length, 3);
  const pollMails = await mails();
  assert.ok(pollMails.every((m) => !m.icalEvent), "no calendar file before the time is set");
  const token = /\/meet\/r\/([A-Za-z0-9_.-]+)/.exec(pollMails.find((m) => m.to === "vera@example.org")!.text)![1];
  const [a, b] = p.poll;
  await act(ben, { action: "scheduling.vote", meetingId: p.id, votes: { [a.id]: "no", [b.id]: "yes" } });
  const external = await publicVote(token, { [b.id]: "yes", [a.id]: "maybe" });
  assert.deepEqual(external.poll.map((s: any) => s.vote), ["maybe", "yes", null]);
  await fails(() => publicVote(token, { [id()]: "yes" }), 400);
  const view = await meetings.meetingView(anna, (await meetings.meetingRow(p.id))!);
  assert.deepEqual(view.poll!.map((s) => [s.yes, s.maybe, s.no]), [[0, 1, 1], [2, 0, 0], [0, 0, 0]]);
  assert.ok(!JSON.stringify(await publicInvitation(token)).includes("Ben"), "votes of others stay hidden");
  await fails(() => act(cleo, { action: "scheduling.decide", meetingId: p.id, slotId: b.id }), 404);
  const decided = await act(anna, { action: "scheduling.decide", meetingId: p.id, slotId: b.id });
  assert.equal(decided.status, "scheduled");
  assert.equal(decided.start, b.start);
  const invites = await mails();
  assert.equal(invites.length, 2);
  assert.ok(invites.every((m) => m.icalEvent?.method === "REQUEST"));
  await fails(() => act(ben, { action: "scheduling.vote", meetingId: p.id, votes: { [b.id]: "yes" } }), 409);
});

test("guest links: their own switch, a waiting room, moderators admit, guests reach only the call", async () => {
  const m = (await meetings.meetingRow(meetingId))!;
  await fails(() => act(anna, { action: "scheduling.guestLink", meetingId, mode: "on" }), 403);
  await act(anna, { action: "workspace.modules", workspaceId: wid, turnOn: ["guestlinks"] });
  const link = await act(anna, { action: "scheduling.guestLink", meetingId, mode: "on" });
  const token = /\/meet\/([A-Za-z0-9_.-]+)$/.exec(link.url)![1];
  assert.equal(readToken(token, "respond"), null, "a guest link is no answer link");
  await fails(() => publicInvitation(token), 404);
  // Members who are not moderators do not manage guests.
  await act(anna, { action: "scheduling.update", meetingId, members: [ben.id, cleo.id] });
  await fails(() => act(cleo, { action: "scheduling.guestLink", meetingId, mode: "new" }), 403);
  // The landing page: title, time and who organises it only.
  const landing = await guests.guestLanding(token);
  assert.equal(landing.title, "Quarterly planning");
  assert.equal(landing.organizer, "Anna");
  assert.ok(!JSON.stringify(landing).match(/Ben|Cleo|ben@|anna@|space|page/i));
  // Knocking: names cleaned; a place in the waiting room and a key.
  await fails(() => guests.knock(token, "   ", "addr-1"), 400);
  const g = await guests.knock(token, " Gina <b>Gast</b> ", "addr-1");
  assert.equal(g.name, "Gina bGast/b");
  assert.equal((await guests.guestState(token, g.guest, g.key)).state, "waiting");
  await fails(() => guests.guestState(token, g.guest, "wrong-key"), 403);
  const organizerNote = await one<{ subtype: string }>("SELECT subtype FROM notifications WHERE user_id=? AND subtype='meeting_guest'", anna.id);
  assert.ok(organizerNote);
  // Waiting guests cannot join a call.
  await fails(() => guestCall.guestJoin({ t: token, guest: g.guest, key: g.key }, id()), 403);
  await fails(() => act(cleo, { action: "scheduling.guest", meetingId, guestId: g.guest, allow: true }), 403);
  const admitted = await act(anna, { action: "scheduling.guest", meetingId, guestId: g.guest, allow: true });
  assert.equal(admitted.guests[0].state, "admitted");
  // Let in, but nobody started the call yet.
  await fails(() => guestCall.guestJoin({ t: token, guest: g.guest, key: g.key }, id()), 409);
  // Anna starts the meeting's call; the guest joins as a participant of its own.
  const annaClient = id();
  const joined = await callStore.joinCall(anna, { kind: "meeting", id: meetingId }, annaClient);
  const guestClient = id();
  const guestJoined = await guestCall.guestJoin({ t: token, guest: g.guest, key: g.key }, guestClient);
  assert.equal(guestJoined.call.id, joined.call.id);
  const people = (await callStore.callViewOf(joined.call.id))!.people;
  assert.deepEqual(people.map((p) => [p.name, !!p.guest]), [["Anna", false], ["Gina bGast/b", true]]);
  // Signalling: offers go both ways; chat and pointer are not for guests.
  const heardByAnna: any[] = [];
  const stopAnna = watchCall(joined.call.id, anna.id, annaClient, (chunk) => {
    for (const line of chunk.split("\n")) if (line.startsWith("data: ")) heardByAnna.push(JSON.parse(line.slice(6)));
  });
  const heardByGuest: any[] = [];
  const stopGuest = watchCall(joined.call.id, g.guest, guestClient, (chunk) => {
    for (const line of chunk.split("\n")) if (line.startsWith("data: ")) heardByGuest.push(JSON.parse(line.slice(6)));
  });
  const auth = { t: token, guest: g.guest, key: g.key };
  await guestCall.guestSignal(auth, joined.call.id, guestClient, { kind: "offer", to: anna.id, sdp: "v=0\r\nm=audio 9 UDP 0\r\na=sendrecv\r\n" });
  assert.equal(heardByAnna.filter((e) => e.kind === "offer" && e.from === g.guest).length, 1);
  await callStore.relaySignal(anna, joined.call.id, annaClient, { kind: "answer", to: g.guest, sdp: "v=0\r\n" });
  assert.equal(heardByGuest.filter((e) => e.kind === "answer").length, 1);
  await fails(() => guestCall.guestSignal(auth, joined.call.id, guestClient, { kind: "chat", text: "hi" }), 403);
  await fails(() => guestCall.guestSignal(auth, joined.call.id, guestClient, { kind: "pointer", screen: anna.id, x: 0.5, y: 0.5 }), 403);
  await fails(() => guestCall.guestSignal(auth, joined.call.id, guestClient, { kind: "offer", to: cleo.id, sdp: "v=0" }), 409);
  await guestCall.guestMedia(auth, joined.call.id, guestClient, { mic: true, cam: true, screen: false });
  assert.deepEqual((await callStore.callViewOf(joined.call.id))!.people[1].media, { mic: true, cam: true, screen: false });
  // The guest's link reaches nothing else: not another meeting's call…
  const other = await act(anna, { action: "scheduling.create", workspaceId: wid, title: "Private", start: future(2), timeZone: zone, duration: 30, members: [ben.id] });
  await fails(() => meetings.requireMeeting({ id: g.guest } as Identity, other.id), 404);
  // …nor a page or the workspace's API (no session, no account).
  assert.equal(await one("SELECT 1 FROM users WHERE id=?", g.guest), undefined);
  // Sent out: out of the call at once, the key worthless.
  await act(anna, { action: "scheduling.guest", meetingId, guestId: g.guest, allow: false });
  assert.ok(heardByGuest.some((e) => e.type === "revoked"));
  assert.equal(await guestCall.guestKeepalive(auth, joined.call.id, guestClient), false);
  await fails(() => guests.guestState(token, g.guest, g.key), 403);
  assert.equal((await callStore.callViewOf(joined.call.id))!.people.length, 1);
  // A new link: the old one stops working.
  const g2 = await guests.knock(token, "Second", "addr-2");
  await act(anna, { action: "scheduling.guestLink", meetingId, mode: "new" });
  await fails(() => guests.guestLanding(token), 404);
  await fails(() => guests.guestState(token, g2.guest, g2.key), 404);
  stopAnna();
  stopGuest();
  await callStore.leaveCall(anna, joined.call.id, annaClient);
  // Switched off for the workspace: every link is dead.
  const fresh = await act(anna, { action: "scheduling.guestLink", meetingId, mode: "on" });
  const freshToken = /\/meet\/([A-Za-z0-9_.-]+)$/.exec(fresh.url)![1];
  await act(anna, { action: "workspace.modules", workspaceId: wid, turnOff: ["guestlinks"] });
  await fails(() => guests.guestLanding(freshToken), 404);
  await act(anna, { action: "workspace.modules", workspaceId: wid, turnOn: ["guestlinks"] });
  void m;
});

test("guests who knock in the same millisecond keep their order in the line", async () => {
  const link = await act(anna, { action: "scheduling.guestLink", meetingId, mode: "new" });
  const token = /\/meet\/([A-Za-z0-9_.-]+)$/.exec(link.url)![1];
  const now = Date.now();
  const knocks = [];
  for (let i = 0; i < 6; i++) knocks.push(await guests.knock(token, `T${i}`, `tie-${i}`, now));
  for (const [i, k] of knocks.entries()) assert.equal((await guests.guestState(token, k.guest, k.key, now)).position, i + 1);
  assert.deepEqual((await guests.waitingGuests(meetingId)).map((g) => g.name).slice(0, 6), ["T0", "T1", "T2", "T3", "T4", "T5"]);
  await act(anna, { action: "scheduling.guestLink", meetingId, mode: "off" });
});

test("the waiting room is rate limited per address and per meeting", async () => {
  const link = await act(anna, { action: "scheduling.guestLink", meetingId, mode: "new" });
  const token = /\/meet\/([A-Za-z0-9_.-]+)$/.exec(link.url)![1];
  const first = await guests.knock(token, "G0", "same-address");
  for (let i = 1; i < 10; i++) await guests.knock(token, `G${i}`, "same-address");
  await fails(() => guests.knock(token, "One too many", "same-address"), 429);
  // Each guest's place in the line (1: next) – a count, no names.
  assert.equal((await guests.guestState(token, first.guest, first.key)).position, 1);
  // The moderators' waiting room (GET /api/scheduling/waiting): who waits, in order.
  const waiting = await guests.waitingGuests(meetingId);
  assert.deepEqual(waiting.slice(0, 2).map((g) => g.name), ["G0", "G1"]);

  for (let i = 0; i < 10; i++) await guests.knock(token, `H${i}`, `address-${i}`);
  // 20 waiting: the room is full.
  await fails(() => guests.knock(token, "Full", "another"), 429);
  await act(anna, { action: "scheduling.guest", meetingId, guestId: first.guest, allow: true });
  assert.equal((await guests.guestState(token, first.guest, first.key)).position, undefined, "let in: no place in the line");
  await act(anna, { action: "scheduling.guestLink", meetingId, mode: "off" });
  assert.equal((await all("SELECT 1 FROM sched_guests WHERE meeting_id=?", meetingId)).length, 0);
});

test("action items of the minutes page become records, each once", async () => {
  const m = (await meetings.meetingRow(meetingId))!;
  const html = `<h2>Aufgaben</h2><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Send the numbers</p></li><li data-type="taskItem" data-checked="true"><p>Done already</p></li><li data-type="taskItem" data-checked="false"><p>Book the room</p></li></ul>`;
  const { htmlState } = await import("../lib/document-server");
  await run("UPDATE documents SET state=?,html=? WHERE page_id=?", htmlState(html), html, m.page_id);
  const db = (await act(anna, { action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Tasks" })).id;
  const first = await act(ben, { action: "scheduling.actions", meetingId, pageId: m.page_id, databaseId: db });
  assert.deepEqual(first.created.map((c: any) => c.text), ["Send the numbers", "Book the room"]);
  const again = await act(ben, { action: "scheduling.actions", meetingId, pageId: m.page_id, databaseId: db });
  assert.equal(again.created.length, 0);
  assert.equal((await all("SELECT 1 FROM rows WHERE page_id=?", db)).length, 2);
  // Another page than the meeting's: refused.
  await fails(() => act(ben, { action: "scheduling.actions", meetingId, pageId: db, databaseId: db }), 404);
});

test("cancel: CANCEL to everyone, the meeting and its addresses gone; minutes page stays", async () => {
  await act(anna, { action: "scheduling.update", meetingId, emails: [{ email: "late@example.org" }] });
  await mails(); // what earlier tests queued goes first
  const pageId = (await meetings.meetingRow(meetingId))!.page_id;
  await act(anna, { action: "scheduling.cancel", meetingId });
  const out = await mails();
  assert.ok(out.length >= 2 && out.every((m) => m.icalEvent?.method === "CANCEL"));
  assert.equal(await meetings.meetingRow(meetingId), undefined);
  assert.equal((await all("SELECT 1 FROM sched_attendees WHERE meeting_id=?", meetingId)).length, 0);
  assert.ok(await one("SELECT 1 FROM pages WHERE id=? AND deleted_at IS NULL", pageId));
  const note = await one<{ subtype: string }>("SELECT subtype FROM notifications WHERE user_id=? AND subtype='meeting_cancel'", ben.id);
  assert.ok(note);
  void otherWid;
});

test("a whole-day meeting (#1901): its day for everyone, no call, no busy time, dates in the invitation", async () => {
  await mails();
  await act(anna, { action: "workspace.modules", workspaceId: wid, turnOn: ["scheduling", "calls", "guestlinks"] });
  const day = future(6).slice(0, 10);
  const m = await act(anna, { action: "scheduling.create", workspaceId: wid, title: "Team day", start: `${day}T11:30`, allDay: true, timeZone: zone, duration: 30, guestLink: true, members: [ben.id], emails: [{ email: "day@example.org" }] });
  assert.deepEqual([m.allDay, m.start, m.duration, m.remindMin, m.calls, m.guestLinks, m.guest, m.running], [true, `${day}T00:00`, 1440, 0, false, false, null, false]);
  const outside = (await mails()).find((x) => x.to.includes("day@example.org"))!;
  assert.match(outside.icalEvent!.content, new RegExp(`DTSTART;VALUE=DATE:${day.replaceAll("-", "")}`));
  assert.match(outside.icalEvent!.content, /TRANSP:TRANSPARENT/);
  assert.match(outside.text, /ganztägig|all day/);
  assert.doesNotMatch(outside.text, /\/meet\/(?!r\/)/, "no call to join");
  // The list names the day; it is the same one in every zone.
  const from = Date.parse(`${day}T00:00:00Z`) - DAY;
  const { meetings: listed } = await meetings.listMeetings(ben, { workspaceId: wid, from, to: from + 3 * DAY });
  const item = listed.find((x) => x.id === m.id)!;
  assert.deepEqual([item.allDay, item.day, item.call], [true, day, false]);
  // Nobody is busy, and nobody is "in a meeting".
  const { localToMs } = await import("../lib/scheduling/time");
  const noon = localToMs(`${day}T12:00`, zone);
  const free = await freeBusy(anna, { workspaceId: wid, users: [ben.id], from: noon - 2 * 3_600_000, to: noon + 3_600_000, duration: 30, zone });
  assert.deepEqual(free.people.find((p) => p.id === ben.id)?.busy, []);
  assert.notEqual((await meetings.meetingStatusFor(anna.id, noon))?.meetingId, m.id);
  // Its call and a guest link are refused by the server.
  await fails(() => act(anna, { action: "scheduling.guestLink", meetingId: m.id, mode: "on" }), 400);
  // A viewer who is not invited does not see it.
  assert.ok(!(await meetings.listMeetings(cleo, { workspaceId: wid, from, to: from + 3 * DAY })).meetings.some((x) => x.id === m.id));
  // A time again, and back: a guest link goes with the time.
  const timed = await act(anna, { action: "scheduling.update", meetingId: m.id, allDay: false, start: `${day}T10:00`, duration: 45, remindMin: 10 });
  assert.deepEqual([timed.allDay, timed.start, timed.duration, timed.calls], [false, `${day}T10:00`, 45, true]);
  await act(anna, { action: "scheduling.guestLink", meetingId: m.id, mode: "on" });
  const again = await act(anna, { action: "scheduling.update", meetingId: m.id, allDay: true });
  assert.deepEqual([again.allDay, again.guest], [true, null]);
  // An older app does not send `allDay`: its other length gives a time.
  assert.equal((await act(anna, { action: "scheduling.update", meetingId: m.id, title: "Team day 2" })).allDay, true);
  assert.equal((await act(anna, { action: "scheduling.update", meetingId: m.id, start: `${day}T10:00`, duration: 60 })).allDay, false);
  await act(anna, { action: "scheduling.cancel", meetingId: m.id });
});

test("MCP: list and plan meetings with the token owner's rights", async () => {
  const { handleMcpMessage } = await import("../lib/mcp");
  const mcp = async (who: Identity, name: string, args: Record<string, unknown>) =>
    JSON.stringify(await handleMcpMessage(who, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
  const writer = { ...anna, apiScope: "write" } as Identity;
  const reader = { ...ben, apiScope: "read" } as Identity;
  const created = await mcp(writer, "create_scheduled_meeting", { workspaceId: wid, title: "From MCP", start: future(4, "15:00"), timeZone: zone, duration: 45, members: [ben.id] });
  assert.match(created, /From MCP/);
  assert.match(await mcp(reader, "list_scheduled_meetings", { workspaceId: wid, days: 10 }), /From MCP/);
  assert.ok(!(await mcp({ ...cleo, apiScope: "read" } as Identity, "list_scheduled_meetings", { workspaceId: wid })).includes("From MCP"));
  assert.match(await mcp(reader, "create_scheduled_meeting", { workspaceId: wid, title: "No", start: future(4), timeZone: zone, duration: 30 }), /isError/);
  // Switched off for the workspace: nothing new; what exists stays readable.
  await act(anna, { action: "workspace.modules", workspaceId: wid, turnOff: ["scheduling"] });
  assert.match(await mcp(writer, "create_scheduled_meeting", { workspaceId: wid, title: "Off", start: future(4), timeZone: zone, duration: 30 }), /isError/);
  assert.match(await mcp(reader, "list_scheduled_meetings", { workspaceId: wid, days: 10 }), /From MCP/);
  await act(anna, { action: "workspace.modules", workspaceId: wid, turnOn: ["scheduling"] });
});

test("schema 173 and the PostgreSQL schema know the tables", async () => {
  const { SCHEMA_VERSION } = await import("../lib/db");
  assert.ok(SCHEMA_VERSION >= 173);
  const { readFileSync } = await import("node:fs");
  const schema = JSON.parse(readFileSync("lib/db-driver/postgres-schema.json", "utf8")) as { tables: { name: string }[] };
  for (const name of ["sched_meetings", "sched_attendees", "sched_occurrences", "sched_poll_slots", "sched_poll_votes", "sched_guests", "sched_actions", "sched_sent"])
    assert.ok(schema.tables.some((t) => t.name === name), name);
});

test("viewers of the workspace plan no meetings, but keep and answer theirs", async () => {
  const input = { action: "scheduling.create", workspaceId: wid, title: "By a viewer", start: "2031-05-06T10:00", timeZone: zone, duration: 30 };
  await fails(() => act(cleo, input), 403);
  await fails(() => act(cleo, { ...input, poll: ["2031-05-06T10:00", "2031-05-07T10:00"] }), 403);
  // Planned while an editor: still theirs to change once they only read.
  await run("UPDATE members SET role='editor' WHERE workspace_id=? AND user_id=?", wid, cleo.id);
  const { id: meetingId } = await act(cleo, input);
  await run("UPDATE members SET role='viewer' WHERE workspace_id=? AND user_id=?", wid, cleo.id);
  await act(cleo, { action: "scheduling.update", meetingId, title: "Still mine" });
  assert.equal((await meetings.requireMeeting(cleo, meetingId)).m.title, "Still mine");
  await act(cleo, { action: "scheduling.cancel", meetingId });
});
