// The calendars of a booking page (#1666, lib/appointments/calendars.ts,
// calendar-events.ts) with Google and Microsoft as small servers in this
// file, never the network: what is asked for when connecting, a time asked
// about live when held and again when confirmed, an hour's grace when a
// calendar does not answer, bookings entered, moved and deleted, and the
// question when an event was changed there. The clock is given (a Monday in
// 2031). CalDAV: tests/appointments-caldav.test.ts.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
import { solveChallenge } from "./helpers/form-proof";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-appointment-calendars-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_FROM = "Flowplan <flowplan@example.test>";
process.env.GOOGLE_CALENDAR_CLIENT_ID = "google-client";
process.env.GOOGLE_CALENDAR_CLIENT_SECRET = "google-secret";
process.env.MS_CALENDAR_CLIENT_ID = "ms-client";
process.env.MS_CALENDAR_CLIENT_SECRET = "ms-secret";

const MINUTE = 60_000,
  HOUR = 60 * MINUTE;
const NOW = Date.UTC(2031, 0, 13, 7); // Monday, 08:00 in Berlin
const at = (day: number, hour: number, minute = 0) => Date.UTC(2031, 0, day, hour - 1, minute); // Berlin time, January
mock.timers.enable({ apis: ["Date"], now: NOW });
const later = (ms: number) => mock.timers.setTime(Date.now() + ms);

const { id, run, one, all } = await import("../lib/db");
const { command } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { setMailSender, flushMailQueue } = await import("../lib/mail");
const { issueChallenge } = await import("../lib/form-protection");
const book = await import("../lib/appointments/book");
const { ownAppointments, exportAppointments } = await import("../lib/appointments/manage");
const { calendarConnected, calendarsRound, accountCalendars, NOT_NOW, without } = await import("../lib/appointments/calendars");
const { checkEntered, work } = await import("../lib/appointments/calendar-events");
const { withContentLocale } = await import("../lib/content-locale");
const { mergeAppointments } = await import("../lib/appointments/lifecycle");
const sync = await import("../lib/calendar-sync");
type CalendarRequest = import("../lib/calendar-sync").CalendarRequest;

// ---- Google and Microsoft ----

type Event = { id: string; summary: string; start: number; end: number; allDay?: boolean; body: Record<string, any> };
const google = { events: new Map<string, Event>(), busy: [] as [number, number][], down: false, scope: undefined as string | undefined };
const graph = { value: [] as Record<string, unknown>[], down: false };
const requests: CalendarRequest[] = [];
let nonce = "";
let account = "anna@gmail.test";
const jwt = (claims: Record<string, unknown>) => ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "sig"].join(".");
const iso = (ms: number) => new Date(ms).toISOString();
function answer(r: CalendarRequest): { status: number; body?: unknown } {
  const url = new URL(r.url);
  if (/\/token$/.test(url.pathname)) {
    const form = new URLSearchParams(r.body);
    if (form.get("grant_type") === "refresh_token") return { status: 200, body: { access_token: "renewed", expires_in: 3600 } };
    const g = url.hostname.includes("google");
    return {
      status: 200,
      body: {
        access_token: "access",
        refresh_token: "refresh",
        expires_in: 3600,
        ...(g && google.scope ? { scope: google.scope } : {}),
        id_token: jwt({ iss: g ? "https://accounts.google.com" : "https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0", aud: g ? "google-client" : "ms-client", nonce, exp: Math.floor(Date.now() / 1000) + 600, email: account, preferred_username: account }),
      },
    };
  }
  if (url.hostname === "www.googleapis.com") {
    if (google.down) return { status: 503 };
    if (url.pathname.endsWith("/calendarList"))
      return { status: 200, body: { items: [{ id: "main", summary: "Anna", accessRole: "owner" }, { id: "team", summary: "Team", accessRole: "reader" }, { id: "gone", summary: "Gone", accessRole: "reader" }] } };
    if (url.pathname.endsWith("/freeBusy")) {
      const asked = JSON.parse(r.body!) as { timeMin: string; timeMax: string; items: { id: string }[] };
      const from = Date.parse(asked.timeMin),
        to = Date.parse(asked.timeMax);
      const taken = [...google.busy, ...[...google.events.values()].filter((e) => !e.allDay).map((e) => [e.start, e.end] as [number, number])].filter(([s, e]) => s < to && e > from);
      return { status: 200, body: { calendars: Object.fromEntries(asked.items.map(({ id }) => [id, id === "gone" ? { errors: [{ domain: "global", reason: "notFound" }], busy: [] } : { busy: id === "main" ? taken.map(([s, e]) => ({ start: iso(s), end: iso(e) })) : [] }])) } };
    }
    const body = r.body ? JSON.parse(r.body) : {};
    const eid = decodeURIComponent(url.pathname.split("/events/")[1] ?? "");
    if (r.method === "POST") {
      if (google.events.has(body.id)) return { status: 409 };
      google.events.set(body.id, { id: body.id, summary: body.summary, start: Date.parse(body.start.dateTime), end: Date.parse(body.end.dateTime), body });
      return { status: 200, body: { id: body.id } };
    }
    const e = google.events.get(eid);
    if (!e) return { status: 404 };
    if (r.method === "PATCH") Object.assign(e, { start: Date.parse(body.start.dateTime), end: Date.parse(body.end.dateTime), allDay: false, body });
    if (r.method === "DELETE") google.events.delete(eid);
    return { status: 200, body: { id: e.id, status: "confirmed", start: e.allDay ? { date: "2031-01-20" } : { dateTime: iso(e.start) }, end: e.allDay ? { date: "2031-01-21" } : { dateTime: iso(e.end) } } };
  }
  if (url.hostname === "graph.microsoft.com") {
    if (graph.down) return { status: 503 };
    if (url.pathname.endsWith("/me/calendars")) return { status: 200, body: { value: [{ id: "outlook", name: "Calendar", canEdit: true }] } };
    if (url.pathname.endsWith("/calendarView")) return { status: 200, body: { value: graph.value } };
  }
  return { status: 599 };
}
sync.calendarSyncTesting({
  transport: async (r) => {
    requests.push(r);
    const a = answer(r);
    return { status: a.status, body: a.body === undefined ? "" : JSON.stringify(a.body) };
  },
  sleep: async () => {},
});
mock.method(console, "error", () => {});

// ---- People and mail ----

type Mail = { to: string; subject: string; text: string; icalEvent?: { method: string; content: string } };
const sent: Mail[] = [];
setMailSender(async (m) => void sent.push(m as Mail));
async function mails(to?: string) {
  await flushMailQueue(Date.now() + 1000);
  // A booking sends its mails in the background as well: one that run has
  // claimed is not in `sent` yet (as in scheduling.test.ts).
  for (let i = 0; i < 200 && (await one("SELECT id FROM mail_queue WHERE sent_at IS NULL LIMIT 1")); i++) await new Promise((done) => setTimeout(done, 10));
  const out = sent.splice(0);
  return to ? out.filter((m) => m.to === to) : out;
}
async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.com`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const act = async (who: Identity, body: Record<string, unknown>): Promise<any> => await command(who, body);
const fails = async (fn: () => unknown, status: number) => assert.rejects(async () => fn(), (e: { status?: number }) => e.status === status);
async function connect(who: Identity, provider: "google" | "microsoft", intent?: import("../lib/calendar-sync").ConnectIntent) {
  const { url, flow } = await sync.startCalendarConnection(who, provider, intent);
  nonce = (await one<{ nonce: string }>("SELECT nonce FROM calendar_oauth_flows WHERE id=?", createHash("sha256").update(flow).digest("hex")))!.nonce;
  const target = new URL(url);
  const cid = await sync.finishCalendarConnection(who, provider, flow, new URLSearchParams({ code: "the-code", state: target.searchParams.get("state")! }), async (c, i) => await calendarConnected(who, c, i));
  return { cid, scope: target.searchParams.get("scope")!, target };
}
const anna = await user("Anna"),
  ben = await user("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await act(anna, { action: "workspace.modules", workspaceId: wid, turnOn: ["scheduling", "calls", "guestlinks", "appointments"] });
const weekly = Object.fromEntries(["1", "2", "3", "4", "5"].map((d) => [d, [["09:00", "17:00"]]]));
const typeId = (await act(anna, { action: "appointments.create", workspaceId: wid, slug: "visit", name: "Visit", timeZone: "Europe/Berlin", weekly, notice: 0, duration: 60, bufferAfter: 30, place: { kind: "address", value: "Main Street 1" } })).id as string;
await act(anna, { action: "appointments.page", workspaceId: wid, slug: "anna", enabled: true });

let n = 0;
async function hold(start: number) {
  const { challenge, difficulty } = issueChallenge(`book:${typeId}`, Date.now() - 5000);
  n++;
  await mails();
  await withContentLocale("en", async () => await book.requestBooking({ page: "anna", type: "visit", start, name: `Guest ${n}`, email: `guest${n}@example.org`, timeZone: "Europe/Berlin", proof: { challenge, nonce: solveChallenge(challenge, difficulty) } }, ""));
  return decodeURIComponent(/\/book\/m\/([^\s"<]+)/.exec((await mails()).find((m) => m.text.includes("/book/m/"))!.text)![1]);
}
const slots = async (day: number) => (await book.bookingSlots({ page: "anna", type: "visit" }, { from: at(day, 0), to: at(day, 24) }, "")).starts;
const live = () => requests.filter((r) => r.url.endsWith("/freeBusy") && Date.parse(JSON.parse(r.body!).timeMax) - Date.parse(JSON.parse(r.body!).timeMin) < 24 * HOUR);
const settings = async () => (await ownAppointments(anna, wid)).calendars;
const notes = async (subtype: string) => await all<{ link: string; params: string }>("SELECT link,params FROM notifications WHERE user_id=? AND subtype=? ORDER BY created_at", anna.id, subtype);
let cid = "";

test("connecting for a booking page asks Google for free/busy times only", async () => {
  const made = await connect(anna, "google", { use: "busy" });
  cid = made.cid;
  assert.deepEqual(made.scope.split(" ").filter((s) => s.includes("calendar")), ["https://www.googleapis.com/auth/calendar.calendarlist.readonly", "https://www.googleapis.com/auth/calendar.events.freebusy"]);
  assert.deepEqual((await settings()).accounts.map(({ reads, enters }) => ({ reads, enters })), [{ reads: true, enters: false }]);
  // These rights do not reach a database view.
  await assert.rejects(sync.listExternalCalendars(anna, cid), /nur für die Terminbuchung/);
  assert.equal((await sync.calendarSyncStatus(anna)).connections[0].sync, false);
  // Unticked on Google's page: refused, and what was allowed stays.
  const before = (await one<{ scope: string }>("SELECT scope FROM calendar_connections WHERE id=?", cid))!.scope;
  google.scope = "openid email";
  await fails(() => connect(anna, "google", { use: "busy" }), 403);
  google.scope = "https://www.googleapis.com/auth/calendar.calendarlist.readonly openid";
  await fails(() => connect(anna, "google", { use: "busy" }), 403);
  google.scope = undefined;
  assert.equal((await one<{ scope: string }>("SELECT scope FROM calendar_connections WHERE id=?", cid))!.scope, before);
});

test("calendars are ticked, only by their owner, and only times are kept", async () => {
  assert.deepEqual((await accountCalendars(anna, cid)).map((c) => [c.id, c.writable]), [["main", true], ["team", false], ["gone", false]]);
  await fails(() => act(ben, { action: "appointments.calendars", busy: [{ connection: cid, calendar: "main" }] }), 404);
  await fails(() => act(anna, { action: "appointments.calendars", busy: [{ connection: cid, calendar: "nope" }] }), 404);
  google.busy = [[at(14, 10), at(14, 11)]];
  await act(anna, { action: "appointments.calendars", busy: [{ connection: cid, calendar: "main" }, { connection: cid, calendar: "team" }] });
  assert.deepEqual((await settings()).calendars.map((c) => [c.name, c.busy, c.target, c.failing]), [["Anna", true, false, false], ["Team", true, false, false]]);
  const row = (await one<{ blocks: string }>("SELECT blocks FROM appt_calendars WHERE calendar_id='main'"))!;
  assert.deepEqual(JSON.parse(row.blocks), [[at(14, 10), at(14, 11)]]);
  assert.ok(!requests.some((r) => /\/events/.test(r.url)), "no event is ever read");
  // Asked in pieces Google answers.
  for (const r of requests.filter((r) => r.url.endsWith("/freeBusy"))) assert.ok(Date.parse(JSON.parse(r.body!).timeMax) - Date.parse(JSON.parse(r.body!).timeMin) <= 60 * 24 * HOUR);
});

test("the overview leaves out what is busy with the buffers, from a short cache", async () => {
  const free = await slots(14);
  assert.ok(free.includes(at(14, 11)));
  // 9:00 and its half hour after reach into the event at 10.
  for (const [h, m] of [[9, 0], [9, 30], [10, 0], [10, 30]]) assert.ok(!free.includes(at(14, h, m)), `${h}:${m}`);
  const before = requests.length;
  await slots(14);
  await slots(15);
  assert.equal(requests.length, before, "from the cache");
  google.busy.push([at(15, 9), at(15, 17)]);
  assert.ok((await slots(15)).length > 0);
  later(3 * MINUTE);
  assert.equal((await slots(15)).length, 0, "read again after two minutes");
});

let token = "";
test("a time is asked about live when it is held and again when it is confirmed", async () => {
  await slots(16);
  // Taken in the calendar a moment ago: the overview does not know yet.
  google.busy.push([at(16, 9), at(16, 10)]);
  assert.ok((await slots(16)).includes(at(16, 9)));
  await assert.rejects(hold(at(16, 9)), (e: { status: number; message: string }) => e.status === 409 && !/kalender/i.test(e.message));
  assert.ok(!(await slots(16)).includes(at(16, 9)), "the overview learned it");
  requests.length = 0;
  token = await hold(at(16, 12));
  assert.deepEqual(live().map((r) => [JSON.parse(r.body!).timeMin, JSON.parse(r.body!).timeMax]), [[iso(at(16, 12)), iso(at(16, 13, 30))]], "exactly the time with its buffers");
  assert.ok(live().every((r) => r.timeout! <= 5000));
  // Something came up before the click.
  google.busy.push([at(16, 12, 30), at(16, 13)]);
  await fails(() => book.confirmBooking(token, ""), 409);
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM sched_meetings"))!.n, 0);
  google.busy.pop();
  assert.equal((await book.confirmBooking(token, "")).state, "confirmed");
  // Nothing is entered: it comes by mail with the calendar file.
  assert.ok((await mails(anna.email))[0].icalEvent);
  await work();
  assert.equal(google.events.size, 0);
  // Moving by half an hour: its own copy in the calendar is not in the way.
  google.busy.push([at(16, 12), at(16, 13)]);
  later(3 * MINUTE);
  assert.ok((await book.moveSlots(token, { from: at(16, 0), to: at(16, 24) }, "")).starts.includes(at(16, 12, 30)));
  assert.equal((await book.moveBooking(token, at(16, 12, 30), "", "")).start, at(16, 12, 30));
  await book.cancelBooking(token, "", "");
  google.busy = [];
});

test("not reached: the last known state counts for an hour, then nobody can book and the member is told once", async () => {
  later(3 * MINUTE);
  await slots(17);
  google.down = true;
  later(50 * MINUTE);
  assert.ok((await slots(17)).length > 0, "last known");
  const held = await hold(at(17, 9));
  await calendarsRound();
  assert.equal((await notes("booking_calendar")).length, 0);
  later(11 * MINUTE);
  await assert.rejects(slots(17), (e: { status: number; message: string }) => e.status === 503 && e.message === NOT_NOW && !/kalender|google/i.test(e.message));
  await fails(() => hold(at(17, 12)), 503);
  await fails(() => book.confirmBooking(held, ""), 503);
  assert.deepEqual((await settings()).calendars.map((c) => c.closed), [true, true]);
  for (let i = 0; i < 6; i++) {
    later(6 * MINUTE);
    await calendarsRound();
  }
  assert.deepEqual((await notes("booking_calendar")).map((x) => x.link), ["#settings/appointments"], "once, for both calendars");
  // Works again, and fails again the same day: not told a second time.
  google.down = false;
  later(6 * MINUTE);
  await calendarsRound();
  assert.ok((await slots(17)).length > 0);
  google.down = true;
  for (let i = 0; i < 16; i++) {
    later(6 * MINUTE);
    await calendarsRound();
  }
  assert.equal((await notes("booking_calendar")).length, 1);
  google.down = false;
  later(6 * MINUTE);
  await calendarsRound();
});

test("one calendar that does not exist any more closes the page, without saying so", async () => {
  await act(anna, { action: "appointments.calendars", busy: [{ connection: cid, calendar: "main" }, { connection: cid, calendar: "gone" }] });
  await fails(() => slots(17), 503);
  assert.equal((await settings()).calendars.find((c) => c.calendar === "gone")!.closed, true);
  await act(anna, { action: "appointments.calendars", busy: [{ connection: cid, calendar: "main" }] });
  assert.ok((await slots(17)).length > 0);
  assert.equal(await one("SELECT 1 FROM appt_calendars WHERE calendar_id IN ('gone','team')"), undefined);
});

test("entering asks for more when it is chosen, and keeps what was allowed", async () => {
  await fails(() => act(anna, { action: "appointments.calendars", target: { connection: cid, calendar: "main" } }), 409);
  const again = await connect(anna, "google", { use: "enter", connection: cid, calendar: "main" });
  assert.equal(again.cid, cid);
  assert.ok(again.scope.includes("calendar.events.owned") && again.scope.includes("calendar.events.freebusy"));
  assert.equal(again.target.searchParams.get("login_hint"), account);
  assert.deepEqual((await settings()).calendars.map((c) => [c.calendar, c.busy, c.target]), [["main", true, true]]);
  await fails(() => act(anna, { action: "appointments.calendars", target: { connection: cid, calendar: "team" } }), 400);
});

const events = () => [...google.events.values()];
test("a booking is entered directly, moved and deleted with the meeting, without a second copy by mail", async () => {
  token = await hold(at(20, 10));
  await book.confirmBooking(token, "");
  const mail = (await mails(anna.email))[0];
  assert.match(mail.subject, /Visit/);
  assert.equal(mail.icalEvent, undefined);
  await work();
  assert.deepEqual(events().map((e) => [e.summary, e.start, e.end]), [[`Visit: Guest ${n}`, at(20, 10), at(20, 11)]]);
  assert.match(events()[0].body.description, /#meeting\//);
  assert.ok(!/guest\d+@/.test(JSON.stringify(events()[0].body)), "nobody is invited by the calendar");
  // Its own entry does not stand in the way of moving it.
  later(3 * MINUTE);
  assert.ok((await book.moveSlots(token, { from: at(20, 0), to: at(20, 24) }, "")).starts.includes(at(20, 10, 30)));
  await book.moveBooking(token, at(20, 10, 30), "", "");
  await work();
  assert.deepEqual(events().map((e) => [e.start, e.end]), [[at(20, 10, 30), at(20, 11, 30)]], "the same event");
  assert.ok((await mails(anna.email)).every((m) => !m.icalEvent));
  await book.cancelBooking(token, "", "");
  await work();
  assert.equal(events().length, 0);
  assert.equal(await one("SELECT 1 FROM appt_events"), undefined);
  assert.ok((await slots(20)).includes(at(20, 10)), "free again at once");
});

test("a calendar that does not take it is tried again, and nothing is entered twice", async () => {
  token = await hold(at(21, 10));
  // Confirmed from the last known state; entering fails.
  google.down = true;
  await book.confirmBooking(token, "");
  await work();
  assert.equal(events().length, 0);
  for (let i = 0; i < 8; i++) {
    later(61 * MINUTE);
    await work();
  }
  const [note, ...more] = await notes("booking_entry");
  assert.match(note.link, /^#meeting\//);
  assert.equal(more.length, 0);
  google.down = false;
  later(61 * MINUTE);
  await Promise.all([work(), work()]);
  assert.equal(events().length, 1);
  // The answer got lost: entered again with the same id.
  await run("UPDATE appt_events SET made=0,done=0,next_at=0");
  await work();
  assert.equal(events().length, 1);
});

test("deleted or moved in the calendar: the member is asked, nothing happens by itself", async () => {
  const b = (await one<{ id: string; meeting_id: string }>("SELECT id,meeting_id FROM appt_bookings WHERE state='confirmed'"))!;
  const check = async () => {
    later(61 * MINUTE);
    await checkEntered();
  };
  const question = async () => (await ownAppointments(anna, wid)).upcoming.find((x) => x.id === b.id)?.question ?? null;
  await check();
  assert.equal(await question(), null);
  // Not reached is not deleted.
  google.down = true;
  await check();
  assert.equal(await question(), null);
  google.down = false;
  const e = events()[0];
  e.start = at(21, 14);
  e.end = at(21, 15);
  await check();
  await check();
  assert.deepEqual(await question(), { found: "moved", start: at(21, 14), end: at(21, 15), canMove: true });
  assert.equal((await notes("booking_ask")).length, 1);
  assert.equal((await one<{ starts_at: number }>("SELECT starts_at FROM appt_bookings WHERE id=?", b.id))!.starts_at, at(21, 10));
  await fails(() => act(ben, { action: "appointments.calendarAnswer", bookingId: b.id, answer: "cancel" }), 404);
  await fails(() => act(anna, { action: "appointments.calendarAnswer", bookingId: b.id, answer: "move", start: at(21, 15) }), 409);
  await mails();
  await act(anna, { action: "appointments.calendarAnswer", bookingId: b.id, answer: "move", start: at(21, 14) });
  assert.equal(Number((await one<{ starts_at: number }>("SELECT starts_at FROM appt_bookings WHERE id=?", b.id))!.starts_at), at(21, 14));
  assert.ok((await mails()).some((m) => /^guest/.test(m.to) && /Moved/.test(m.subject)));
  assert.equal(await question(), null);
  await work();
  // Moved back by "keep".
  events()[0].start = at(21, 9);
  await check();
  assert.equal((await question())!.found, "moved");
  await act(anna, { action: "appointments.calendarAnswer", bookingId: b.id, answer: "keep" });
  await work();
  assert.equal(events()[0].start, at(21, 14));
  // A whole day has no time to move to.
  events()[0].allDay = true;
  await check();
  assert.deepEqual([(await question())!.found, (await question())!.canMove], ["day", false]);
  await act(anna, { action: "appointments.calendarAnswer", bookingId: b.id, answer: "keep" });
  await work();
  // Deleted: entered again, or cancelled.
  google.events.clear();
  await check();
  assert.equal((await question())!.found, "deleted");
  await act(anna, { action: "appointments.calendarAnswer", bookingId: b.id, answer: "keep" });
  await work();
  assert.equal(events().length, 1);
  google.events.clear();
  await check();
  await mails();
  await act(anna, { action: "appointments.calendarAnswer", bookingId: b.id, answer: "cancel" });
  assert.equal((await one<{ state: string }>("SELECT state FROM appt_bookings WHERE id=?", b.id))!.state, "cancelled");
  assert.ok((await mails()).some((m) => /^guest/.test(m.to) && /Cancelled/.test(m.subject)));
  await work();
  assert.equal(await one("SELECT 1 FROM appt_events"), undefined);
});

// A team's booking (#1656): in every host's own calendar, and what happens
// to it in one of them is only asked of that person.
test("a team's booking: an entry per host, moved, handed over and asked about one by one", async () => {
  google.busy = [];
  account = "ben-team@gmail.test";
  const bens = await connect(ben, "google", { use: "enter" });
  await act(ben, { action: "appointments.calendars", target: { connection: bens.cid, calendar: "main" } });
  const teamId = (await act(anna, { action: "appointments.team", workspaceId: wid, title: "Crew" })).id as string;
  for (const u of [anna, ben]) await act(anna, { action: "appointments.teamMember", teamId, userId: u.id, hosts: true });
  await act(ben, { action: "appointments.teamAnswer", teamId, agree: true });
  const both = (await act(anna, { action: "appointments.create", workspaceId: wid, teamId, together: true, slug: "both", name: "Both", timeZone: "Europe/Berlin", weekly, notice: 0, duration: 60, confirm: false, place: { kind: "address", value: "x" } })).id as string;
  await act(anna, { action: "appointments.team", teamId, enabled: true });
  const { challenge, difficulty } = issueChallenge(`book:${both}`, Date.now() - 5000);
  await mails();
  await withContentLocale("en", async () => await book.requestBooking({ page: "crew", type: "both", start: at(27, 10), name: "Tia", email: "tia@example.org", timeZone: "Europe/Berlin", proof: { challenge, nonce: solveChallenge(challenge, difficulty) } }, ""));
  const token = decodeURIComponent(/\/book\/m\/([^\s"<]+)/.exec((await mails("tia@example.org"))[0].text)![1]);
  await work();
  assert.deepEqual(events().map((e) => e.start), [at(27, 10), at(27, 10)]);
  const b = (await one<{ id: string }>("SELECT id FROM appt_bookings WHERE type_id=?", both))!;
  const entry = async (u: Identity) => (await one<{ event_id: string }>("SELECT e.event_id FROM appt_events e JOIN calendar_connections c ON c.id=e.connection_id WHERE e.booking_id=? AND c.user_id=?", b.id, u.id))?.event_id ?? "";
  await book.moveBooking(token, at(27, 13), "", "");
  await work();
  assert.deepEqual(events().map((e) => e.start), [at(27, 13), at(27, 13)]);
  // Ben deletes his: Ben is asked, Anna is not and cannot answer for him.
  google.events.delete(await entry(ben));
  later(61 * MINUTE);
  await checkEntered();
  const asked = async (u: Identity) => (await ownAppointments(u, wid)).upcoming.find((x) => x.id === b.id)?.question?.found ?? null;
  assert.deepEqual([await asked(anna), await asked(ben)], [null, "deleted"]);
  await fails(() => act(anna, { action: "appointments.calendarAnswer", bookingId: b.id, answer: "keep" }), 409);
  await act(ben, { action: "appointments.calendarAnswer", bookingId: b.id, answer: "keep" });
  await work();
  assert.equal(events().length, 2);
  await book.cancelBooking(token, "", "");
  await work();
  assert.equal(events().length, 0);
  // In turn and handed over: out of one calendar, into the other.
  const turn = (await act(anna, { action: "appointments.create", workspaceId: wid, teamId, hosts: [{ id: anna.id, priority: 2 }, { id: ben.id }], slug: "turn", name: "Turn", timeZone: "Europe/Berlin", weekly, notice: 0, duration: 60, confirm: false, place: { kind: "address", value: "x" } })).id as string;
  const second = issueChallenge(`book:${turn}`, Date.now() - 5000);
  await withContentLocale("en", async () => await book.requestBooking({ page: "crew", type: "turn", start: at(28, 10), name: "Tia", email: "tia@example.org", timeZone: "Europe/Berlin", proof: { challenge: second.challenge, nonce: solveChallenge(second.challenge, second.difficulty) } }, ""));
  await work();
  const t = (await one<{ id: string }>("SELECT id FROM appt_bookings WHERE type_id=?", turn))!;
  const whose = async () => (await all<{ name: string }>("SELECT u.name FROM appt_events e JOIN calendar_connections c ON c.id=e.connection_id JOIN users u ON u.id=c.user_id WHERE e.booking_id=? AND e.gone=0", t.id)).map((r) => r.name);
  assert.deepEqual(await whose(), ["Anna"]);
  google.events.clear(); // one mock is everybody's calendar
  await run("UPDATE appt_events SET made=0 WHERE booking_id=?", t.id);
  await act(anna, { action: "appointments.host", bookingId: t.id, to: ben.id });
  await work();
  assert.deepEqual(await whose(), ["Ben"]);
  assert.equal(events().length, 1);
  await act(anna, { action: "appointments.teamDelete", teamId });
  await run("DELETE FROM sched_meetings");
  await run("DELETE FROM appt_bookings WHERE type_name='Turn' OR type_name='Both'");
  await act(ben, { action: "calendarSync.disconnect", connectionId: bens.cid });
  google.events.clear();
  await run("DELETE FROM appt_events");
  await mails();
});

test("Microsoft: least rights, the refresh asks for its own; free, declined and cancelled events do not count", async () => {
  account = "anna@contoso.test";
  const made = await connect(anna, "microsoft", { use: "busy" });
  assert.ok(made.scope.includes("Calendars.ReadBasic") && !made.scope.includes("ReadWrite"));
  const day = 22;
  const e = (hour: number, over: Record<string, unknown> = {}) => ({ start: { dateTime: iso(at(day, hour)).slice(0, 19), timeZone: "UTC" }, end: { dateTime: iso(at(day, hour + 1)).slice(0, 19), timeZone: "UTC" }, showAs: "busy", ...over });
  graph.value = [e(9), e(11, { showAs: "free" }), e(12, { responseStatus: { response: "declined" } }), e(13, { isCancelled: true }), e(15, { showAs: "tentative" }), { start: { dateTime: "2031-01-23T00:00:00" }, end: { dateTime: "2031-01-24T00:00:00" }, isAllDay: true, showAs: "oof" }];
  await act(anna, { action: "appointments.calendars", busy: [{ connection: made.cid, calendar: "outlook" }] });
  const view = requests.findLast((r) => r.url.includes("/calendarView"))!;
  assert.ok(!/subject|body|location|attendees/.test(new URL(view.url).searchParams.get("$select")!));
  const free = await slots(day);
  assert.deepEqual([9, 10, 11, 12, 13].map((h) => free.includes(at(day, h))), [false, true, true, true, true]);
  for (const h of [14, 15]) assert.ok(!free.includes(at(day, h)), `${h}`);
  assert.equal((await slots(23)).length, 0, "the whole day in the person's zone");
  assert.ok((await slots(24)).includes(at(24, 9)));
  requests.length = 0;
  later(2 * HOUR);
  await slots(24);
  const refresh = new URLSearchParams(requests.find((r) => r.url.endsWith("/token"))!.body!);
  assert.ok(refresh.get("scope")!.includes("Calendars.ReadBasic") && !refresh.get("scope")!.includes("ReadWrite"));
  const more = await connect(anna, "microsoft", { use: "enter", connection: made.cid, calendar: "outlook" });
  assert.ok(more.scope.includes("Calendars.ReadWrite"));
  assert.deepEqual((await settings()).calendars.filter((c) => c.target).map((c) => c.calendar), ["outlook"], "one calendar for bookings");
});

test("own time is cut out of what is busy", () => {
  assert.deepEqual(without([[0, 10], [12, 20]], [5, 14]), [[0, 5], [14, 20]]);
  assert.deepEqual(without([[0, 10]], null), [[0, 10]]);
});

test("export, merging accounts and disconnecting", async () => {
  const data = (await exportAppointments(anna, wid))!;
  assert.deepEqual(data.calendars.map((c) => [c.name, c.busy, c.bookingsEntered]), [["Calendar", true, true]]);
  account = "ben@gmail.test";
  const bens = await connect(ben, "google", { use: "enter" });
  await act(ben, { action: "appointments.calendars", busy: [{ connection: bens.cid, calendar: "main" }], target: { connection: bens.cid, calendar: "main" } });
  await mergeAppointments(ben.id, anna.id);
  await run("UPDATE calendar_connections SET user_id=? WHERE user_id=?", anna.id, ben.id);
  assert.deepEqual((await settings()).calendars.map((c) => [c.calendar, c.busy, c.target]), [["outlook", true, true], ["main", true, false]]);
  for (const a of (await settings()).accounts) await act(anna, { action: "calendarSync.disconnect", connectionId: a.id });
  assert.equal(await one("SELECT 1 FROM appt_calendars"), undefined, "the busy times are gone");
  requests.length = 0;
  assert.ok((await slots(23)).length > 0);
  assert.equal(requests.length, 0);
});
