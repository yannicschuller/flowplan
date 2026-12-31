// The two step dialogs of scheduling (#953 follow-up):
//   - "Meeting planen" (lib/meeting-wizard.ts): the defaults of the quick
//     path, proposals on working days, end and length, the repeat, what is
//     missing per step, the one scheduling.create it sends – and that the
//     server takes it whole: meeting, agenda page, poll and guest link in
//     one transaction, nothing left after a refused one;
//   - "Kalender verbinden" (lib/calendar-connect.ts): iCal and CalDAV
//     addresses, the tiles the instance offers, the steps per kind, what is
//     missing, the commands; and the iCal test (lib/journal-extras.ts
//     testIcsCalendar): counts the events, refuses what is no calendar,
//     demo accounts and other schemes – never the network (a local fetcher).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-scheduling-wizards-"));
process.env.APP_URL = "https://flowplan.example.test";
const { id, run, one, all } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { LIMITS } = await import("../lib/scheduling/meetings");
const wizard = await import("../lib/meeting-wizard");
const connect = await import("../lib/calendar-connect");
const { deviceCalendarSettings } = await import("../lib/native-app");
const { testIcsCalendar } = await import("../lib/journal-extras");

const draft = (patch: Partial<import("../lib/meeting-wizard").MeetingDraft> = {}) => ({
  ...wizard.defaultMeetingDraft({ start: "2030-01-04T10:00", zone: "Europe/Berlin", spaceId: "s1" }),
  title: "Weekly",
  ...patch,
});

test("meeting: the defaults are the quick path's – next time, 30 minutes, page in the first space, reminder 10", () => {
  const d = wizard.defaultMeetingDraft({ start: "2030-01-04T10:00", zone: "Europe/Berlin", spaceId: "s1" });
  assert.equal(d.kind, "time");
  assert.equal(d.duration, 30);
  assert.equal(d.remind, 10);
  assert.equal(d.spaceId, "s1");
  assert.deepEqual(d.members, []);
  assert.equal(d.guestLink, false);
  // 4 Jan 2030 is a Friday: the proposals skip the weekend.
  assert.deepEqual(d.slots, ["2030-01-07T10:00", "2030-01-08T10:00", "2030-01-09T10:00"]);
  assert.equal(wizard.defaultMeetingDraft({ start: "2030-01-04T10:00", zone: "UTC", kind: "poll" }).kind, "poll");
  assert.deepEqual(wizard.MEETING_LIMITS, LIMITS, "the wizard's limits are the server's");
});

test("meeting: end and length, across midnight", () => {
  assert.deepEqual(wizard.endOf({ start: "2030-01-04T10:00", duration: 45 }), { end: "10:45", nextDay: false });
  assert.deepEqual(wizard.endOf({ start: "2030-01-04T23:30", duration: 60 }), { end: "00:30", nextDay: true });
  assert.equal(wizard.durationTo("2030-01-04T10:00", "11:15"), 75);
  assert.equal(wizard.durationTo("2030-01-04T23:00", "01:00"), 120);
  assert.equal(wizard.durationTo("2030-01-04T10:00", "10:00"), 24 * 60);
  assert.equal(wizard.addDays("2030-12-31T09:30", 1), "2031-01-01T09:30");
});

test("meeting: what is missing, with its step", () => {
  assert.deepEqual(wizard.meetingProblems(draft()), []);
  assert.deepEqual(wizard.meetingProblems(draft({ title: "  " })), [{ problem: "title", step: 0 }]);
  assert.deepEqual(wizard.meetingProblems(draft({ duration: 2 })), [{ problem: "duration", step: 1 }]);
  assert.deepEqual(wizard.meetingProblems(draft({ start: "2030-01-04" })), [{ problem: "start", step: 1 }]);
  assert.deepEqual(wizard.meetingProblems(draft({ freq: "weekly", until: "2029-12-01" })), [{ problem: "until", step: 1 }]);
  // A poll needs two different complete times.
  assert.deepEqual(wizard.meetingProblems(draft({ kind: "poll", slots: ["2030-01-07T10:00", "2030-01-07T10:00", ""] })), [{ problem: "slots", step: 1 }]);
  assert.deepEqual(wizard.meetingProblems(draft({ kind: "poll", start: "", slots: ["2030-01-08T10:00", "2030-01-07T10:00"] })), []);
});

test("meeting: the payload – once, a series, a poll; addresses only with mail, the guest link only where allowed", () => {
  const ctx = { workspaceId: "w1", guestLinks: true, mail: true };
  const once = wizard.meetingPayload(draft({ emails: [{ email: "a@example.org" }], guestLink: true, members: ["u1", "u1"] }), ctx);
  assert.deepEqual(once, {
    action: "scheduling.create",
    workspaceId: "w1",
    title: "Weekly",
    agenda: "",
    timeZone: "Europe/Berlin",
    duration: 30,
    start: "2030-01-04T10:00",
    members: ["u1"],
    emails: [{ email: "a@example.org" }],
    remindMin: 10,
    spaceId: "s1",
    guestLink: true,
  });
  const series = wizard.meetingPayload(draft({ freq: "weekly", interval: 2, count: 5 }), ctx);
  assert.deepEqual(series.rule, { freq: "weekly", interval: 2, count: 5 });
  assert.deepEqual(wizard.meetingPayload(draft({ freq: "monthly", until: "2030-06-01", count: 3 }), ctx).rule, { freq: "monthly", interval: 1, until: "2030-06-01" });
  const poll = wizard.meetingPayload(draft({ kind: "poll", freq: "weekly", slots: ["2030-01-09T10:00", "2030-01-07T10:00", ""] }), { ...ctx, mail: false, guestLinks: false });
  assert.deepEqual(poll.poll, ["2030-01-07T10:00", "2030-01-09T10:00"]);
  assert.equal(poll.start, "2030-01-07T10:00");
  assert.equal("rule" in poll, false, "a poll has no repeat");
  const noMail = wizard.meetingPayload(draft({ emails: [{ email: "a@example.org" }], guestLink: true, spaceId: "" }), { ...ctx, mail: false, guestLinks: false });
  assert.deepEqual(noMail.emails, []);
  assert.equal("guestLink" in noMail, false);
  assert.equal(noMail.spaceId, null);
  const calendar = wizard.meetingPayload(draft(), { ...ctx, calendar: { pageId: "p", viewId: "v" } });
  assert.deepEqual(calendar.calendar, { pageId: "p", viewId: "v" });
});

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.com`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const future = (days: number, time = "10:00") => `${new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)}T${time}`;

test("meeting: the server takes the wizard's payload whole – and leaves nothing behind when it refuses", async () => {
  const anna = await user("Anna"),
    ben = await user("Ben");
  const wid = await createWorkspace(anna.id, "Team");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  const space = (await bootstrap(anna, wid)).spaces[0].id;
  await command(anna, { action: "workspace.modules", workspaceId: wid, turnOn: ["scheduling", "calls", "guestlinks"] });
  const ctx = { workspaceId: wid, guestLinks: true, mail: false };
  const base = wizard.defaultMeetingDraft({ start: future(3), zone: "Europe/Berlin", spaceId: space });
  const made = (await command(anna, wizard.meetingPayload({ ...base, title: "Planung", members: [ben.id], agenda: "Rückblick\nAusblick", guestLink: true }, ctx))) as { id: string };
  const row = await one<{ page_id: string | null; status: string; remind_min: number; guest_nonce: string | null }>("SELECT page_id,status,remind_min,guest_nonce FROM sched_meetings WHERE id=?", made.id);
  assert.equal(row?.status, "scheduled");
  assert.equal(row?.remind_min, 10);
  assert.ok(row?.page_id, "the agenda and minutes page");
  assert.ok(row?.guest_nonce, "the guest link");
  assert.equal((await all("SELECT 1 FROM sched_attendees WHERE meeting_id=?", made.id)).length, 1);
  // A poll from the defaults' proposals.
  const poll = (await command(anna, wizard.meetingPayload({ ...base, kind: "poll", title: "Wann?", slots: wizard.defaultProposals(future(3)) }, ctx))) as { id: string };
  assert.equal((await all("SELECT 1 FROM sched_poll_slots WHERE meeting_id=?", poll.id)).length, 3);
  // A member of another workspace: refused, and no meeting, page or slot is left.
  const olaf = await user("Olaf");
  const before = { meetings: (await all("SELECT id FROM sched_meetings")).length, pages: (await all("SELECT id FROM pages WHERE workspace_id=?", wid)).length };
  await assert.rejects(() => command(anna, wizard.meetingPayload({ ...base, title: "Kaputt", members: [olaf.id], guestLink: true }, ctx)));
  assert.equal((await all("SELECT id FROM sched_meetings")).length, before.meetings);
  assert.equal((await all("SELECT id FROM pages WHERE workspace_id=?", wid)).length, before.pages);
});

test("meeting: a whole day (#1901) – the day alone, without guest link or page, a reminder only when chosen", () => {
  const d = { ...wizard.defaultMeetingDraft({ start: "2030-01-04T09:00", zone: "Europe/Berlin", spaceId: "s1", allDay: true }), title: "Team day", guestLink: true };
  assert.equal(d.spaceId, "");
  assert.deepEqual(wizard.meetingProblems(d), []);
  const body = wizard.meetingPayload(d, { workspaceId: "w", guestLinks: true, mail: true });
  assert.equal(body.allDay, true);
  assert.equal(body.start, "2030-01-04T00:00");
  assert.equal(body.duration, 1440);
  assert.equal(body.remindMin, 0);
  assert.equal(body.guestLink, undefined);
  // Its own reminder (#1994), kept apart from the one of a time.
  const evening = { ...d, dayRemind: wizard.ALL_DAY_REMIND.evening };
  const remindOf = (draft: typeof d) => wizard.meetingPayload(draft, { workspaceId: "w", guestLinks: true, mail: true }).remindMin;
  assert.equal(remindOf(evening), 360);
  assert.equal(remindOf({ ...evening, allDay: false }), 10);
  // Switched off again it has the time it was opened with; a poll votes on times.
  const timed = wizard.meetingPayload({ ...d, allDay: false }, { workspaceId: "w", guestLinks: true, mail: true });
  assert.deepEqual([timed.start, timed.duration, timed.allDay, timed.guestLink], ["2030-01-04T09:00", 30, undefined, true]);
  assert.equal(wizard.meetingPayload({ ...d, kind: "poll" }, { workspaceId: "w", guestLinks: true, mail: true }).allDay, undefined);
});

test("calendar: iCal and CalDAV addresses as the server takes them", () => {
  assert.deepEqual(connect.icsAddress("  webcal://cal.example.org/a.ics "), { url: "https://cal.example.org/a.ics", problem: null });
  assert.equal(connect.icsAddress("").problem, "empty");
  assert.equal(connect.icsAddress("http://cal.example.org/a.ics").problem, "scheme");
  assert.equal(connect.icsAddress("https://user:pw@cal.example.org/a.ics").problem, "invalid");
  assert.deepEqual(connect.caldavAddress("cloud.example.org"), { url: "https://cloud.example.org", problem: null });
  assert.equal(connect.caldavAddress("https://cloud.example.org/dav?x=1").problem, "invalid");
  assert.equal(connect.caldavAddress("ftp://cloud.example.org").problem, "scheme");
  assert.equal(connect.caldavAddress(" ").problem, "empty");
});

test("calendar: the tiles – iCal needs a journal, providers as set up, the accounts connected", () => {
  const status = {
    providers: [
      { id: "google" as const, configured: false },
      { id: "microsoft" as const, configured: true },
      { id: "caldav" as const, configured: true },
    ],
    connections: [{ id: "c1", provider: "caldav" as const, account: "anna@dav.example.org", lastError: null, createdAt: 1 }],
    mappings: [],
  };
  assert.deepEqual(
    connect.kindTiles(status, { demo: false }).map((t) => [t.kind, t.connectionId ?? "", !!t.disabled]),
    [
      ["ics", "", false],
      ["caldav", "", false],
      ["microsoft", "", false],
      ["account", "c1", false],
    ],
  );
  // An iCal link needs no journal any more (#1924).
  assert.equal(connect.kindTiles(status, { demo: false })[0].disabled, false);
  assert.deepEqual(connect.kindTiles(status, { demo: true }).map((t) => t.kind), ["ics"]);
  assert.deepEqual(connect.kindTiles(null, { demo: false }).map((t) => t.kind), ["ics"]);
  // In the phone app also the device's own calendars (#1756).
  assert.deepEqual(connect.kindTiles(status, { demo: false, device: true }).map((t) => t.kind), ["ics", "device", "caldav", "microsoft", "account"]);
  assert.deepEqual(connect.kindTiles(status, { demo: true, device: true }).map((t) => t.kind), ["ics"]);
  assert.deepEqual(connect.calendarSteps("device"), ["kind"]);
});

test("calendar: the steps per kind, what is missing, the quick path and the commands", () => {
  assert.deepEqual(connect.calendarSteps("ics"), ["kind", "address", "sync", "place", "summary"]);
  assert.deepEqual(connect.calendarSteps("caldav"), ["kind", "address", "sync", "place", "summary"]);
  assert.deepEqual(connect.calendarSteps("google"), ["kind", "signin"]);
  assert.deepEqual(connect.calendarSteps("account"), ["kind", "sync", "place", "summary"]);
  const ics = { ...connect.emptyCalendarDraft({ journalId: "j1" }), icsUrl: "webcal://cal.example.org/a.ics" };
  assert.equal(connect.quickReady(ics), true);
  // One's own calendar (#1924): a name and a colour when given.
  const own = { ...ics, journalId: "" };
  assert.equal(connect.quickReady(own), true);
  assert.deepEqual(connect.calendarProblems(own), []);
  assert.deepEqual(connect.icalPayload(own, "w1"), { action: "icalCalendar.add", workspaceId: "w1", url: "https://cal.example.org/a.ics" });
  assert.deepEqual(connect.icalPayload({ ...own, icalName: " Proton ", icalColor: "#12b886" }, "w1"), { action: "icalCalendar.add", workspaceId: "w1", url: "https://cal.example.org/a.ics", name: "Proton", color: "#12b886" });
  // Plain http is the server's to decide there, never for a journal.
  assert.equal(connect.quickReady({ ...own, icsUrl: "http://nas.local/a.ics" }), true);
  assert.equal(connect.quickReady({ ...ics, icsUrl: "http://nas.local/a.ics" }), false);
  assert.deepEqual(connect.calendarProblems(ics), []);
  assert.deepEqual(connect.icsPayload(ics), { action: "journal.settings", pageId: "j1", icsUrl: "https://cal.example.org/a.ics" });
  assert.deepEqual(connect.calendarProblems({ ...ics, icsUrl: "ftp://x" }).map((p) => p.problem), ["url", "url"]);
  const dav = connect.emptyCalendarDraft({ kind: "caldav" });
  assert.deepEqual(connect.stepProblems(dav, "address"), ["server", "username", "password", "connect"]);
  const filled = { ...dav, server: "dav.example.org", username: "anna", password: "secret" };
  assert.deepEqual(connect.stepProblems(filled, "address"), ["connect"]);
  assert.deepEqual(connect.caldavPayload({ ...filled, username: " anna " }), { url: "dav.example.org", username: "anna", password: "secret" });
  const linked = { ...filled, password: "", connectionId: "c1" };
  assert.deepEqual(connect.stepProblems(linked, "address"), []);
  assert.deepEqual(connect.stepProblems(linked, "sync"), ["calendar"]);
  assert.deepEqual(connect.stepProblems({ ...linked, calendarId: "/cal/work/" }, "place"), ["database"]);
  assert.deepEqual(connect.stepProblems({ ...linked, calendarId: "/cal/work/", pageId: "p1" }, "place"), ["view"]);
  const done = { ...linked, calendarId: "/cal/work/", calendarName: "Arbeit", pageId: "p1", viewId: "v1" };
  assert.deepEqual(connect.calendarProblems(done), []);
  assert.deepEqual(connect.mappingPayload(done, { move: true }), {
    action: "calendarSync.map",
    connectionId: "c1",
    pageId: "p1",
    viewId: "v1",
    calendarId: "/cal/work/",
    calendarName: "Arbeit",
    move: true,
  });
  assert.equal(JSON.stringify(connect.mappingPayload(done)).includes("secret"), false);
  // A new database (#1752): named like the calendar unless typed.
  const fresh = { ...done, pageId: connect.NEW_DATABASE, viewId: "" };
  assert.deepEqual(connect.stepProblems(fresh, "place"), ["space"]);
  assert.deepEqual(connect.stepProblems({ ...fresh, newTitle: " ", newSpaceId: "s1" }, "place"), ["title"]);
  assert.deepEqual(connect.calendarProblems({ ...fresh, newSpaceId: "s1" }), []);
  assert.deepEqual(connect.mappingPayload({ ...fresh, newSpaceId: "s1" }), {
    action: "calendarSync.map",
    connectionId: "c1",
    newDatabase: { spaceId: "s1", title: "Arbeit" },
    calendarId: "/cal/work/",
    calendarName: "Arbeit",
  });
});

test("calendar: the iCal test counts events, refuses what is no calendar, the demo and other schemes", async () => {
  const anna = await user("Ics");
  const asked: string[] = [];
  const answer = (body: string) => async (url: string) => {
    asked.push(url);
    return { url, status: 200, type: "text/calendar", body, data: Buffer.from(body), headers: {} };
  };
  const ics = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "UID:1",
    "SUMMARY:Standup",
    "DTSTART:20300107T090000Z",
    "DTEND:20300107T091500Z",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:2",
    "SUMMARY:Review",
    "DTSTART;VALUE=DATE:20300108",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  assert.deepEqual(await testIcsCalendar(anna, { url: "webcal://cal.example.org/team.ics" }, answer(ics)), { url: "https://cal.example.org/team.ics", events: 2 });
  assert.deepEqual(asked, ["https://cal.example.org/team.ics"]);
  await assert.rejects(() => testIcsCalendar(anna, { url: "https://cal.example.org/page" }, answer("<html></html>")), /keinen Kalender/);
  await assert.rejects(() => testIcsCalendar(anna, { url: "http://cal.example.org/a.ics" }, answer(ics)));
  await assert.rejects(() => testIcsCalendar(anna, { url: "" }, answer(ics)), /Adresse/);
  await assert.rejects(() => testIcsCalendar({ ...anna, demo: true } as Identity, { url: "https://cal.example.org/a.ics" }, answer(ics)), (e: { status?: number }) => e.status === 403);
  assert.equal(asked.length, 2, "the other refusals ask nobody");
});

test("calendar: the app's settings are offered by the phone app from 1.6 on", () => {
  let opened = 0;
  const app = (version: string, openSettings: (() => void) | undefined = () => void opened++) => ({ platform: "ios" as const, version, openSettings });
  for (const version of ["1.6.0", "1.6.1", "1.10.0", "2.0.0"]) deviceCalendarSettings(app(version))?.();
  assert.equal(opened, 4);
  for (const version of ["1.5.9", "0.9.0", ""]) assert.equal(deviceCalendarSettings(app(version)), undefined);
  assert.equal(deviceCalendarSettings({ platform: "ios", version: "1.6.1" }), undefined);
  assert.equal(deviceCalendarSettings(undefined), undefined);
});
