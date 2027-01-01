// Booking pages (#1655, lib/appointments/) with the database: the block,
// choosing and confirming a time, no time given away twice (also when two
// ask at once), moving and cancelling through the signed link, what the
// public answers say and do not say, mails, reminders, forgetting visitors,
// leaving, merging accounts. The clock is given (a Monday in 2031), mail
// goes to a local sender.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
import { solveChallenge } from "./helpers/form-proof";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-appointments-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_FROM = "Flowplan <flowplan@example.test>";
const { id, run, one, all } = await import("../lib/db");
const { command } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { setMailSender, flushMailQueue } = await import("../lib/mail");
const { issueChallenge } = await import("../lib/form-protection");
const book = await import("../lib/appointments/book");
const { ownAppointments, exportAppointments } = await import("../lib/appointments/manage");
const { appointmentsRound } = await import("../lib/appointments/rounds");
const { registerCalendarCheck } = await import("../lib/appointments/free");
const { onBookingChange } = await import("../lib/appointments/events");
const { withContentLocale } = await import("../lib/content-locale");
const { currentTx } = await import("../lib/db-driver/context");

type Mail = { to: string; subject: string; text: string; html: string; icalEvent?: { method: string; content: string } };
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
const linkIn = (m: Mail) => decodeURIComponent(/\/book\/m\/([^\s"<]+)/.exec(m.text)![1]);
// The mail with the visitor's link: mails to different people go out at the
// same time, so the member's may come first.
const linkOf = (list: Mail[]) => linkIn(list.find((m) => m.text.includes("/book/m/"))!);

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.com`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const fails = async (fn: () => unknown, status: number, text?: RegExp) =>
  assert.rejects(async () => fn(), (e: { status?: number; name?: string; message: string }) => (e.status === status || (status === 400 && e.name === "ZodError")) && (!text || text.test(e.message)));
const act = async (who: Identity, body: Record<string, unknown>): Promise<any> => await command(who, body);

const HOUR = 3_600_000,
  DAY = 24 * HOUR;
const NOW = Date.UTC(2031, 0, 13, 7); // Monday, 08:00 in Berlin
const at = (day: number, hour: number, minute = 0) => Date.UTC(2031, 0, day, hour - 1, minute); // Berlin time, January
const anna = await user("Anna"),
  ben = await user("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const weekly = Object.fromEntries(["1", "2", "3", "4", "5"].map((d) => [d, [["09:00", "17:00"]]]));
const types: Record<string, string> = {};
const typeOf = (slug: string) => types[slug];
let n = 0;
const request = (type: string, start: number, over: Record<string, unknown> = {}, now = NOW) => {
  const { challenge, difficulty } = issueChallenge(`book:${typeOf(type)}`, now - 5000);
  n++;
  return withContentLocale("en", async () => await book.requestBooking({ page: "anna", type, start, name: `Guest ${n}`, email: `guest${n}@example.org`, timeZone: "America/New_York", proof: { challenge, nonce: solveChallenge(challenge, difficulty) }, ...over }, "", now));
};
const slots = async (type: string, day: number, now = NOW) => (await book.bookingSlots({ page: "anna", type: type }, { from: at(day, 0), to: at(day, 24) }, "", now)).starts;
// Booked and confirmed: the token of the last mail.
async function booked(type: string, start: number, over: Record<string, unknown> = {}, now = NOW) {
  await mails();
  await request(type, start, over, now);
  const token = linkOf(await mails());
  assert.equal((await book.confirmBooking(token, "", now)).state, "confirmed");
  return token;
}

test("off until the owners switch it on, and only with the scheduled meetings", async () => {
  await fails(() => act(anna, { action: "appointments.create", workspaceId: wid, name: "Call" }), 403);
  await act(anna, { action: "workspace.modules", workspaceId: wid, turnOn: ["scheduling", "calls", "guestlinks", "appointments"] });
  for (const [slug, over] of Object.entries({
    intro: { name: "Intro call", place: { kind: "call" }, questions: [{ id: "topic", label: "Topic", kind: "short", required: true }] },
    visit: { name: "Visit", place: { kind: "address", value: "Main Street 1" }, bufferBefore: 15, bufferAfter: 30, perDay: 2 },
    direct: { name: "Direct", place: { kind: "link", value: "https://meet.example.org/x" }, confirm: false, duration: 60 },
  }))
    types[slug] = (await act(anna, { action: "appointments.create", workspaceId: wid, slug, timeZone: "Europe/Berlin", weekly, notice: 60, ...over })).id;
  await act(anna, { action: "appointments.page", workspaceId: wid, slug: "anna", intro: "Hello" });
});

test("a page that is off, unknown or belongs to a switched-off block is the same: not there", async () => {
  assert.equal(await book.bookingPage("anna"), null, "still off");
  assert.equal(await book.bookingPage("nobody"), null);
  await act(anna, { action: "appointments.page", workspaceId: wid, enabled: true });
  const page = await book.bookingPage("anna");
  assert.deepEqual(Object.keys(page!).sort(), ["intro", "name", "slug", "types"]);
  assert.equal(page!.types.length, 3);
  // The place's details, the member's address and ids are not in it.
  const offer = await book.bookingOffer("anna", "direct", NOW);
  for (const secret of ["meet.example.org", "anna@example.com", anna.id, wid]) assert.ok(!JSON.stringify([page, offer]).includes(secret), secret);
  await act(anna, { action: "appointments.update", typeId: typeOf("visit"), enabled: false });
  const answers = await Promise.all(
    [["anna", "visit"], ["anna", "nothing"], ["nobody", "intro"]].map(async ([p, t]) => await book.bookingSlots({ page: p, type: t }, { from: NOW, to: NOW + DAY }, "", NOW).then(() => "ok", (e) => `${e.status} ${e.message}`)),
  );
  assert.equal(new Set(answers).size, 1);
  assert.match(answers[0], /^404/);
  await act(anna, { action: "appointments.update", typeId: typeOf("visit"), enabled: true });
  await act(anna, { action: "workspace.modules", workspaceId: wid, turnOff: ["guestlinks"] });
  assert.equal(await book.bookingOffer("anna", "intro", NOW), null, "a Flowplan call needs guest links");
  await act(anna, { action: "workspace.modules", workspaceId: wid, turnOn: ["guestlinks"] });
});

test("others cannot take the address or change the types", async () => {
  await fails(() => act(ben, { action: "appointments.page", workspaceId: wid, slug: "anna" }), 409);
  await fails(() => act(ben, { action: "appointments.update", typeId: typeOf("intro"), name: "x" }), 404);
  await fails(() => act(ben, { action: "appointments.delete", typeId: typeOf("intro") }), 404);
  await fails(() => act(anna, { action: "appointments.page", workspaceId: wid, slug: "Not ok" }), 400);
  // An address kept free for Flowplan is not free – not one with a wrong letter.
  await fails(() => act(anna, { action: "appointments.page", workspaceId: wid, slug: "link" }), 400, /schon vergeben/);
});

let token = "";
test("choosing holds the time for 15 minutes; only the click makes it firm", async () => {
  await fails(() => request("intro", at(14, 10)), 400); // the required question
  assert.deepEqual(await request("intro", at(14, 10), { answers: { topic: "Boats <b>" }, name: "Eve", email: "Eve@Example.org" }), { state: "held" });
  const [mail, ...more] = await mails();
  assert.equal(more.length, 0, "Anna hears nothing yet");
  assert.equal(mail.to, "eve@example.org");
  assert.equal(mail.subject, "Please confirm: Intro call");
  assert.ok(!/Eve|Boats/.test(mail.text), "nothing the visitor typed goes to an address that may not be theirs");
  assert.match(mail.text, /4:00/, "in the visitor's time zone");
  token = linkIn(mail);
  assert.ok(!(await slots("intro", 14)).includes(at(14, 10)));
  assert.ok(!(await slots("visit", 14)).includes(at(14, 10)), "held for every type of the host");
  await fails(() => request("intro", at(14, 10), { answers: { topic: "x" } }), 409);
  // Reading is not confirming.
  for (let i = 0; i < 3; i++) assert.equal((await book.publicBooking(token, "", NOW)).state, "held");
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM sched_meetings"))!.n, 0);
  // Sixteen minutes later the time is free again and the link says so.
  const later = NOW + 16 * 60_000;
  assert.equal((await book.publicBooking(token, "", later)).state, "expired");
  await fails(() => book.confirmBooking(token, "", later), 410);
  assert.ok((await slots("intro", 14, later)).includes(at(14, 10)));
});

test("confirmed: a scheduled meeting with a guest link, mails with the calendar file", async () => {
  const changes: string[] = [];
  const off = onBookingChange(async (c) => void changes.push(c.kind));
  assert.equal((await book.confirmBooking(token, "", NOW)).state, "confirmed");
  assert.equal((await book.confirmBooking(token, "", NOW)).state, "confirmed", "a second click changes nothing");
  off();
  assert.deepEqual(changes, ["made"]);
  const m = (await one<{ id: string; title: string; organizer_id: string; starts_at: number }>("SELECT * FROM sched_meetings"))!;
  assert.equal(m.title, "Intro call: Eve");
  assert.equal(m.organizer_id, anna.id);
  assert.equal(Number(m.starts_at), at(14, 10));
  const all2 = await mails();
  const [toEve] = all2.filter((x) => x.to === "eve@example.org"),
    [toAnna] = all2.filter((x) => x.to === "anna@example.com");
  assert.equal(all2.length, 2);
  assert.equal(toEve.subject, "Booked: Intro call");
  assert.match(toEve.text, /https:\/\/flowplan\.example\.test\/meet\//, "the guest link of the call");
  assert.ok(!toEve.text.includes("anna@example.com") && !toEve.icalEvent!.content.includes("anna@example.com"));
  assert.match(toEve.icalEvent!.content.replace(/\r?\n /g, ""), /LOCATION:https/);
  assert.equal(toAnna.icalEvent!.method, "REQUEST");
  assert.match(toAnna.text, /Boats <b>/);
  assert.match(toAnna.html, /Boats &lt;b&gt;/);
  assert.ok(await one("SELECT 1 FROM notifications WHERE user_id=? AND subtype='booking_new'", anna.id));
  // The answers are for the member it was booked with.
  const { meetingView, meetingRow } = await import("../lib/scheduling/meetings");
  const row = (await meetingRow(m.id))!;
  assert.deepEqual((await meetingView(anna, row, NOW)).booking?.answers, [{ label: "Topic", value: "Boats <b>" }]);
  assert.equal((await meetingView(ben, row, NOW)).booking, null);
  assert.ok(!(await all<{ detail: string | null }>("SELECT * FROM audit")).some((a) => JSON.stringify(a).includes("Eve")), "no visitor in the activity log");
  assert.equal((await ownAppointments(anna, wid, NOW)).upcoming.length, 1);
});

test("two at once for the same time: exactly one gets it", async () => {
  for (const type of ["direct", "visit"]) {
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => request(type, at(15, type === "direct" ? 10 : 14))));
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1, type);
    for (const r of results) if (r.status === "rejected") assert.equal(r.reason.status, 409);
  }
  // Overlapping, not equal, and of two types.
  const mixed = await Promise.allSettled([request("direct", at(16, 10)), request("intro", at(16, 10, 30), { answers: { topic: "x" } })]);
  assert.equal(mixed.filter((r) => r.status === "fulfilled").length, 1);
  const spans = await all<{ s: number; e: number }>("SELECT starts_at s,ends_at e FROM appt_bookings WHERE state<>'cancelled' ORDER BY starts_at");
  for (let i = 1; i < spans.length; i++) assert.ok(Number(spans[i].s) >= Number(spans[i - 1].e));
});

test("the time is looked at again when it is confirmed", async () => {
  await mails();
  await request("intro", at(17, 10), { answers: { topic: "x" } });
  const held = linkOf(await mails());
  await act(anna, { action: "scheduling.create", workspaceId: wid, title: "Secret board", start: "2031-01-17T10:00", timeZone: "Europe/Berlin", duration: 30 });
  await assert.rejects(async () => await book.confirmBooking(held, "", NOW), (e: { status: number; message: string }) => e.status === 409 && !/Secret|board/.test(e.message));
  assert.equal((await book.publicBooking(held, "", NOW)).state, "held");
});

test("a further calendar is asked before, never inside, the transaction", async () => {
  const asked: { inside: boolean; start: number }[] = [];
  const off = registerCalendarCheck(async (_host, start) => {
    asked.push({ inside: !!currentTx(), start });
    return start !== at(20, 11);
  });
  try {
    await fails(() => request("intro", at(20, 11), { answers: { topic: "x" } }), 409);
    const t = await booked("intro", at(20, 12), { answers: { topic: "x" } });
    assert.equal(asked.length, 3, "when held and when confirmed");
    assert.ok(asked.every((a) => !a.inside));
    await book.cancelBooking(t, "", "", NOW);
  } finally {
    off();
  }
});

test("buffers, notice and bookings a day", async () => {
  // Visit: 15 minutes before, 30 after, two a day. Two buffers may overlap,
  // so the longer one counts.
  await booked("visit", at(21, 12));
  const free = await slots("visit", 21);
  for (const [h, m, ok] of [[11, 0, true], [11, 30, false], [12, 0, false], [12, 30, false], [12, 45, false], [13, 0, true]] as const) assert.equal(free.includes(at(21, h, m)), ok, `${h}:${m}`);
  const other = await slots("direct", 21);
  assert.ok(!other.includes(at(21, 11)) && other.includes(at(21, 10, 30)), "an hour before 11:45 has room, one before 12:00 has not");
  await booked("visit", at(21, 15));
  assert.deepEqual(await slots("visit", 21), [], "two a day");
  assert.ok((await slots("direct", 21)).length > 0);
  assert.equal((await slots("intro", 13))[0], at(13, 9), "an hour's notice at eight");
  await fails(() => request("direct", at(18, 10)), 409); // Saturday
  await fails(() => request("direct", at(21, 9, 10)), 409); // not on offer
});

test("visitors looking at the same day at once: the calendars are read once, and a new appointment shows at once", async () => {
  const { registerBusySource } = await import("../lib/scheduling/freebusy");
  let readings = 0;
  const forget = registerBusySource(async () => (readings++, new Map()));
  try {
    const lists = await Promise.all(Array.from({ length: 4 }, () => slots("direct", 22)));
    assert.equal(readings, 1);
    assert.ok(lists[0].includes(at(22, 10)));
    for (const list of lists) assert.deepEqual(list, lists[0]);
    // A meeting entered meanwhile: gone from the next list, however recent the last.
    const meeting = await act(anna, { action: "scheduling.create", workspaceId: wid, title: "Dentist", start: "2031-01-22T10:00", timeZone: "Europe/Berlin", duration: 60 });
    assert.ok(!(await slots("direct", 22)).includes(at(22, 10)));
    assert.equal(readings, 2);
    await run("DELETE FROM sched_meetings WHERE id=?", meeting.id);
    assert.deepEqual(await slots("direct", 22), lists[0]);
  } finally {
    forget();
  }
});

test("moving: by the visitor and by the member; the old time is free again", async () => {
  const t = await booked("direct", at(22, 10), { email: "mo@example.org", name: "Mo" }).catch(async () => {
    // "direct" needs no click: the mail with the link came with the booking.
    return "";
  });
  const link = t || linkIn((await mails("mo@example.org"))[0]);
  await mails();
  assert.ok((await book.moveSlots(link, { from: at(22, 0), to: at(22, 24) }, "", NOW)).starts.includes(at(22, 10, 30)), "its own time does not stand in the way");
  const moved = await book.moveBooking(link, at(22, 14), "train", "", NOW);
  assert.equal(moved.start, at(22, 14));
  assert.ok((await slots("direct", 22)).includes(at(22, 10)));
  await fails(() => book.moveBooking(link, at(19, 14), "", "", NOW), 409); // Sunday
  const first = await mails();
  assert.deepEqual(first.map((m) => m.to).sort(), ["anna@example.com", "mo@example.org"]);
  assert.match(first.find((m) => m.to === "anna@example.com")!.text, /train/);
  assert.match(first.find((m) => m.to === "mo@example.org")!.icalEvent!.content, /SEQUENCE:1/);
  const b = (await one<{ meeting_id: string }>("SELECT b.meeting_id FROM appt_bookings b JOIN appt_visitors v ON v.booking_id=b.id WHERE v.email='mo@example.org'"))!;
  // A note for herself goes to nobody.
  await act(anna, { action: "scheduling.update", meetingId: b.meeting_id, agenda: "Private: be careful" });
  assert.deepEqual(await mails(), []);
  await act(anna, { action: "scheduling.update", meetingId: b.meeting_id, start: "2031-01-22T16:00", timeZone: "Europe/Berlin" });
  assert.equal((await book.publicBooking(link, "", NOW)).start, at(22, 16));
  const [mo] = await mails("mo@example.org");
  assert.match(mo.text, /Anna moved/);
  assert.ok(!mo.text.includes("Private"));
});

test("cancelling: by the visitor, by the member; twice is once", async () => {
  const link = await booked("visit", at(23, 10), { email: "cy@example.org" });
  await mails();
  assert.equal((await book.cancelBooking(link, "ill", "", NOW)).state, "cancelled");
  assert.equal((await book.cancelBooking(link, "ill", "", NOW)).state, "cancelled");
  const out = await mails();
  assert.equal(out.length, 2);
  assert.ok(out.every((m) => m.icalEvent!.method === "CANCEL"));
  assert.ok((await slots("visit", 23)).includes(at(23, 10)));
  await fails(() => book.moveBooking(link, at(23, 12), "", "", NOW), 409);
  const second = await booked("visit", at(23, 10), { email: "di@example.org" });
  const b = (await one<{ meeting_id: string }>("SELECT b.meeting_id FROM appt_bookings b JOIN appt_visitors v ON v.booking_id=b.id WHERE v.email='di@example.org'"))!;
  await mails();
  await act(anna, { action: "scheduling.cancel", meetingId: b.meeting_id });
  assert.match((await mails("di@example.org"))[0].text, /Anna cancelled/);
  assert.equal((await book.publicBooking(second, "", NOW)).state, "cancelled");
  assert.ok((await one<{ n: number }>("SELECT COUNT(*) n FROM appt_bookings WHERE state='cancelled'"))!.n >= 2, "still there to be counted");
});

test("links: signed, for one booking, of no other kind", async () => {
  const { signToken } = await import("../lib/scheduling/tokens");
  const b = (await one<{ id: string; nonce: string }>("SELECT id,nonce FROM appt_bookings LIMIT 1"))!;
  const good = signToken({ scope: "booking", meeting: b.id, attendee: null, nonce: b.nonce, expires: NOW + DAY });
  await book.publicBooking(good, "", NOW);
  for (const bad of [null, "", "x.y", `${good}x`, signToken({ scope: "guest", meeting: b.id, attendee: null, nonce: b.nonce, expires: NOW + DAY }), signToken({ scope: "booking", meeting: b.id, attendee: null, nonce: "other-nonce-000000", expires: NOW + DAY }), signToken({ scope: "booking", meeting: id(), attendee: null, nonce: b.nonce, expires: NOW + DAY })])
    await fails(() => book.publicBooking(bad, "", NOW), 404);
  await fails(() => book.publicBooking(good, "", NOW + 2 * DAY), 404);
});

test("the spam check: no proof, a used one, a filled honeypot, too many times held", async () => {
  await fails(() => request("intro", at(24, 10), { answers: { topic: "x" }, proof: undefined }), 400);
  const { challenge, difficulty } = issueChallenge(`book:${typeOf("intro")}`, NOW - 5000);
  const proof = { challenge, nonce: solveChallenge(challenge, difficulty) };
  const same = { answers: { topic: "x" }, proof, email: "spam@example.org" };
  assert.deepEqual(await request("intro", at(24, 9), { ...same, website: "https://spam" }), { state: "held" });
  assert.equal(await one("SELECT 1 FROM appt_visitors WHERE email='spam@example.org'"), undefined);
  await request("intro", at(24, 9), same);
  await fails(() => request("intro", at(24, 10), same), 400);
  for (const h of [10, 11]) await request("intro", at(24, h), { ...same, ...fresh() });
  await fails(() => request("intro", at(24, 12), { ...same, ...fresh() }), 429);
  function fresh() {
    const c = issueChallenge(`book:${typeOf("intro")}`, NOW - 5000);
    return { proof: { challenge: c.challenge, nonce: solveChallenge(c.challenge, c.difficulty) } };
  }
});

test("the hour a clock change repeats: the second one is booked, not the first", async () => {
  await act(anna, { action: "appointments.create", workspaceId: wid, name: "Night", slug: "night", timeZone: "Europe/Berlin", duration: 60, notice: 0, horizon: 30, confirm: false, weekly: { "7": [["02:00", "04:00"]] }, place: { kind: "address", value: "x" } }).then((t) => (types.night = t.id));
  const now = Date.UTC(2031, 9, 20, 8);
  const second = Date.UTC(2031, 9, 26, 1); // 02:00 for the second time
  await request("night", second, {}, now);
  assert.equal(Number((await one<{ starts_at: number }>("SELECT starts_at FROM sched_meetings WHERE title LIKE 'Night:%'"))!.starts_at), second);
  const { starts } = await book.bookingSlots({ page: "anna", type: "night" }, { from: second - 3 * HOUR, to: second + 3 * HOUR }, "", now);
  assert.deepEqual(starts, [second - HOUR, second + HOUR], "02:00 the first time and 03:00");
});

test("reminders: the ones that are due, once, not for what was booked later", async () => {
  await booked("visit", at(27, 10), { email: "re@example.org" }, NOW);
  await mails();
  await appointmentsRound(at(26, 9, 59));
  assert.deepEqual(await mails("re@example.org"), []);
  await appointmentsRound(at(26, 10, 1));
  await appointmentsRound(at(26, 10, 2));
  const day = await mails("re@example.org");
  assert.deepEqual(day.map((m) => m.subject), ["Reminder: Visit"]);
  assert.match(day[0].text, /Main Street 1/);
  await appointmentsRound(at(27, 9, 1));
  assert.equal((await mails("re@example.org")).length, 1);
  await booked("visit", at(27, 14), { email: "late@example.org" }, at(27, 9, 1));
  await mails();
  await appointmentsRound(at(27, 9, 2));
  assert.deepEqual(await mails("late@example.org"), [], "a day before was before the booking");
});

test("visitors are forgotten 30 days after, the bookings stay to be counted", async () => {
  const before = (await one<{ n: number }>("SELECT COUNT(*) n FROM appt_bookings WHERE state<>'held'"))!.n;
  await appointmentsRound(Date.UTC(2031, 1, 27));
  const left = await all<{ email: string }>("SELECT v.email FROM appt_visitors v JOIN appt_bookings b ON b.id=v.booking_id WHERE b.ends_at<?", Date.UTC(2031, 0, 27));
  assert.deepEqual(left, []);
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM appt_bookings WHERE state<>'held'"))!.n, before);
  assert.deepEqual(await all("SELECT 1 FROM sched_meetings WHERE title LIKE '%Eve%'"), []);
  assert.deepEqual(await all("SELECT 1 FROM sched_attendees WHERE email='eve@example.org'"), []);
  const out = (await exportAppointments(anna, wid))!;
  assert.ok(out.bookings.some((b) => b.visitor === null) && out.types.length === 4);
});

test("opening the link over HTTP changes nothing, a click from elsewhere is refused", async () => {
  const { GET, POST } = await import("../app/api/book/[...path]/handler");
  await mails();
  await request("intro", at(29, 10), { answers: { topic: "x" } });
  const token = linkOf(await mails());
  const params = (path: string) => ({ params: Promise.resolve({ path: [path] }) });
  const url = (path: string) => `https://flowplan.example.test/api/book/${path}?t=${encodeURIComponent(token)}`;
  for (let i = 0; i < 2; i++) {
    const res = await GET(new Request(url("booking")), params("booking"));
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as { state: string }).state, "held");
    assert.equal(res.headers.get("set-cookie"), null);
  }
  for (const path of ["confirm", "cancel", "move", "request"]) assert.equal((await GET(new Request(url(path)), params(path))).status, 404, path);
  const elsewhere = new Request(url("confirm"), { method: "POST", headers: { Origin: "https://elsewhere.example" }, body: JSON.stringify({ t: token }) });
  assert.equal((await POST(elsewhere, params("confirm"))).status, 403);
  assert.equal((await book.publicBooking(token, "", NOW)).state, "held");
  // Unknown, or with a type that is gone: the same answer.
  const answers = await Promise.all(["page=nobody&type=intro", "page=anna&type=gone"].map(async (q) => {
    const res = await GET(new Request(`https://flowplan.example.test/api/book/slots?${q}&from=${at(20, 0)}&to=${at(21, 0)}`), params("slots"));
    return [res.status, await res.text()];
  }));
  assert.deepEqual(answers[0], answers[1]);
  await book.cancelBooking(token, "", "", NOW);
});

test("accounts merge: the types join the target's page, bookings move", async () => {
  const { mergeAccounts } = await import("../lib/account-merge");
  const twin = await user("Twin");
  await run("INSERT INTO members VALUES(?,?,?)", wid, twin.id, "editor");
  await act(twin, { action: "appointments.create", workspaceId: wid, name: "Intro call", slug: "intro", place: { kind: "address", value: "y" } });
  await mergeAccounts(anna, twin.id, anna.id);
  const own = await ownAppointments(anna, wid, NOW);
  assert.equal(own.page.slug, "anna");
  assert.ok(own.types.some((t) => t.slug === "intro") && own.types.some((t) => t.slug === "intro-2"));
});

test("leaving: upcoming appointments are cancelled, nothing is left", async () => {
  await act(ben, { action: "appointments.page", workspaceId: wid, slug: "ben-page", enabled: true });
  const t = await act(ben, { action: "appointments.create", workspaceId: wid, slug: "visit", name: "Visit", timeZone: "Europe/Berlin", weekly, notice: 0, confirm: false, place: { kind: "address", value: "z" } });
  types.visit = t.id;
  await mails();
  await request("visit", at(28, 10), { page: "ben-page", email: "zoe@example.org" });
  await mails();
  const { removeFromWorkspace } = await import("../lib/workspace-lifecycle");
  await removeFromWorkspace(ben.id, wid);
  const [mail] = await mails("zoe@example.org");
  assert.match(mail.subject, /^Cancelled/);
  // The page goes with them: nothing to book again there.
  assert.doesNotMatch(mail.text, /\/book\//);
  for (const table of ["appt_bookings", "sched_meetings"]) assert.equal((await one<{ n: number }>(`SELECT COUNT(*) n FROM ${table} WHERE ${table === "appt_bookings" ? "host_id" : "organizer_id"}=?`, ben.id))!.n, 0, table);
  assert.equal(await one("SELECT 1 FROM appt_visitors WHERE email='zoe@example.org'"), undefined);
  assert.equal(await book.bookingPage("ben-page"), null);
});
