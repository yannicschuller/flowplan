// Team booking pages (#1656, lib/appointments/team.ts, hosts.ts) with the
// database: who may do what, consent, in turn and together, two visitors at
// once, calendars that are not reached, what the public and the managers can
// see, handing a booking over, and a member who leaves or merges. The clock
// is given (a Monday in 2031), mail goes to a local sender, calendars never
// to the network.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
import { solveChallenge } from "./helpers/form-proof";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-appt-teams-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_FROM = "Flowplan <flowplan@example.test>";
const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR;
const NOW = Date.UTC(2031, 0, 13, 7); // Monday, 08:00 in Berlin
const at = (day: number, hour: number) => Date.UTC(2031, 0, day, hour - 1); // Berlin time, January
mock.timers.enable({ apis: ["Date"], now: NOW });
mock.method(console, "error", () => {});

const { id, run, one, all } = await import("../lib/db");
const { command } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { setMailSender, flushMailQueue } = await import("../lib/mail");
const { issueChallenge } = await import("../lib/form-protection");
const book = await import("../lib/appointments/book");
const { ownAppointments, exportAppointments } = await import("../lib/appointments/manage");
const { teamAppointments } = await import("../lib/appointments/team");
const { createLink } = await import("../lib/appointments/one-time");
const { registerCalendarCheck } = await import("../lib/appointments/free");
const { endAppointments, mergeAppointments } = await import("../lib/appointments/lifecycle");
const { setNoShow } = await import("../lib/appointments/afterwards");
const { withContentLocale } = await import("../lib/content-locale");
const { calendarSyncTesting } = await import("../lib/calendar-sync");
calendarSyncTesting({ transport: async () => ({ status: 503, body: "" }), sleep: async () => {} });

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
const fails = async (fn: () => unknown, status: number, text?: RegExp) =>
  assert.rejects(async () => fn(), (e: { status?: number; name?: string; message: string }) => (e.status === status || (status === 400 && e.name === "ZodError")) && (!text || text.test(e.message)));

const olga = await user("Olga"); // the owner
const [anna, ben, cem, dora, gina] = [await user("Anna"), await user("Ben"), await user("Cem"), await user("Dora"), await user("Gina")];
const wid = await createWorkspace(olga.id, "Company");
for (const u of [anna, ben, cem, dora, gina]) await run("INSERT INTO members VALUES(?,?,?)", wid, u.id, "editor");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gina.id);
await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["scheduling", "appointments"] });
const weekly = Object.fromEntries(["1", "2", "3", "4", "5"].map((d) => [d, [["09:00", "17:00"]]]));
const basics = { timeZone: "Europe/Berlin", weekly, notice: 0, reminders: [], confirm: false, duration: 60, step: 60, place: { kind: "address", value: "Main Street 1" } };
const team = async (title: string, members: Identity[], over: Record<string, unknown> = {}) => {
  const made = await act(olga, { action: "appointments.team", workspaceId: wid, title });
  for (const m of members) {
    await act(olga, { action: "appointments.teamMember", teamId: made.id, userId: m.id, hosts: true });
    await act(m, { action: "appointments.teamAnswer", teamId: made.id, agree: true });
  }
  await act(olga, { action: "appointments.team", teamId: made.id, enabled: true, ...over });
  return made as { id: string; slug: string };
};
const type = async (teamId: string, slug: string, over: Record<string, unknown> = {}) => await act(olga, { action: "appointments.create", workspaceId: wid, teamId, name: slug, slug, ...basics, ...over });

let n = 0;
const request = (typeId: string, where: Record<string, unknown>, start: number, now = NOW) => {
  const { challenge, difficulty } = issueChallenge(`book:${typeId}`, now - 5000);
  n++;
  return withContentLocale("en", async () => await book.requestBooking({ ...where, start, name: `Guest ${n}`, email: `guest${n}@example.org`, timeZone: "Europe/Berlin", proof: { challenge, nonce: solveChallenge(challenge, difficulty) } }, "", now));
};
const slots = async (where: Record<string, unknown>, day: number) => (await book.bookingSlots(where, { from: at(day, 0), to: at(day, 0) + DAY }, "", NOW)).starts;
const last = async () => (await one<{ id: string; host_id: string | null; meeting_id: string; team_id: string }>("SELECT b.* FROM appt_bookings b JOIN appt_visitors v ON v.booking_id=b.id WHERE v.email=?", `guest${n}@example.org`))!;
const cohosts = async (bookingId: string) => (await all<{ user_id: string }>("SELECT user_id FROM appt_booking_hosts WHERE booking_id=?", bookingId)).map((r) => r.user_id);
const tokenIn = (list: Mail[]) => decodeURIComponent(/\/book\/m\/([^\s"<]+)/.exec(list.find((m) => m.to === `guest${n}@example.org`)!.text)![1]);
const counts = async (typeId: string) => Object.fromEntries((await all<{ name: string; n: number }>("SELECT u.name,COUNT(*) n FROM appt_bookings b JOIN users u ON u.id=b.host_id WHERE b.type_id=? GROUP BY u.name", typeId)).map((r) => [r.name, Number(r.n)]));

test("rights: owners make pages and choose who manages them, members say yes themselves", async () => {
  await fails(() => act(anna, { action: "appointments.team", workspaceId: wid, title: "Sales" }), 403);
  const sales = await act(olga, { action: "appointments.team", workspaceId: wid, title: "Sales" });
  assert.equal(sales.enabled, false);
  // Whoever has nothing to do with it does not learn of it.
  await fails(() => teamAppointments(anna, sales.id), 404);
  await fails(() => act(anna, { action: "appointments.team", teamId: sales.id, title: "Mine" }), 404);
  assert.deepEqual((await ownAppointments(anna, wid)).teams, []);
  // Guests and people of elsewhere cannot be added.
  const eve = await user("Eve");
  for (const u of [gina, eve]) await fails(() => act(olga, { action: "appointments.teamMember", teamId: sales.id, userId: u.id, hosts: true }), 400);
  await act(olga, { action: "appointments.teamMember", teamId: sales.id, userId: anna.id, manages: true });
  // A manager changes the page, but neither who manages it nor deletes it.
  await act(anna, { action: "appointments.team", teamId: sales.id, intro: "Hello" });
  await fails(() => act(anna, { action: "appointments.teamMember", teamId: sales.id, userId: ben.id, manages: true }), 403);
  await fails(() => act(anna, { action: "appointments.teamDelete", teamId: sales.id }), 403);

  // Ben is asked; until he agrees nobody can book him.
  await act(anna, { action: "appointments.teamMember", teamId: sales.id, userId: ben.id, hosts: true });
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND subtype='booking_team'", ben.id))!.n, 1);
  const talk = await type(sales.id, "talk");
  assert.deepEqual([talk.hosts, talk.open], [[{ id: ben.id, priority: 1 }], false]);
  await act(anna, { action: "appointments.team", teamId: sales.id, enabled: true });
  assert.equal(await book.bookingOffer(sales.slug, "talk", NOW), null);
  await fails(() => act(anna, { action: "appointments.teamAnswer", teamId: sales.id, agree: true }), 404);
  assert.deepEqual((await ownAppointments(ben, wid)).teams.map((t) => [t.title, t.asked, t.agreed, t.manages]), [["Sales", true, false, false]]);
  await act(ben, { action: "appointments.teamAnswer", teamId: sales.id, agree: true });
  assert.equal((await book.bookingOffer(sales.slug, "talk", NOW))!.page.name, "Sales");
  // Being on the page does not let him change it.
  await fails(() => act(ben, { action: "appointments.update", typeId: talk.id, name: "x" }), 404);
  await fails(() => createLink(ben, { typeId: talk.id }, NOW), 404);
  // Hosts are members of the page.
  await fails(() => act(anna, { action: "appointments.update", typeId: talk.id, hosts: [{ id: cem.id }] }), 400);
  // Leaving is his own decision as well.
  await act(ben, { action: "appointments.teamAnswer", teamId: sales.id, agree: false });
  assert.equal(await book.bookingOffer(sales.slug, "talk", NOW), null);
  await act(olga, { action: "appointments.teamDelete", teamId: sales.id });
  assert.equal(await book.bookingPage(sales.slug), null);
});

test("in turn: open while one is free, spread evenly, a priority first", async () => {
  const support = await team("Support", [anna, ben, cem]);
  const t = await type(support.id, "help");
  const HELP = { page: support.slug, type: "help" };
  for (let i = 0; i < 3; i++) assert.equal((await request(t.id, HELP, at(20, 10))).state, "confirmed");
  // Three free members, three bookings of the same time.
  assert.deepEqual(await counts(t.id), { Anna: 1, Ben: 1, Cem: 1 });
  assert.ok(!(await slots(HELP, 20)).includes(at(20, 10)));
  await fails(() => request(t.id, HELP, at(20, 10)), 409);
  for (let i = 0; i < 3; i++) await request(t.id, HELP, at(21, 9 + i));
  assert.deepEqual(await counts(t.id), { Anna: 2, Ben: 2, Cem: 2 });
  await act(olga, { action: "appointments.update", typeId: t.id, hosts: [{ id: anna.id, priority: 1 }, { id: ben.id, priority: 1 }, { id: cem.id, priority: 2 }] });
  for (let i = 0; i < 2; i++) await request(t.id, HELP, at(22, 9 + i));
  assert.equal((await counts(t.id)).Cem, 4);
  await request(t.id, HELP, at(22, 9)); // Cem is taken
  assert.notEqual((await last()).host_id, cem.id);
  await act(olga, { action: "appointments.teamDelete", teamId: support.id });
  // What is booked stays with its member.
  assert.ok((await one<{ n: number }>("SELECT COUNT(*) n FROM appt_bookings WHERE host_id=? AND state='confirmed'", cem.id))!.n >= 4);
  await run("DELETE FROM sched_meetings");
  await run("DELETE FROM appt_bookings");
  await mails();
});

test("two visitors at once: two members, then nobody; together only one", async () => {
  const duo = await team("Duo", [anna, ben]);
  const t = await type(duo.id, "fast"),
    both = await type(duo.id, "both", { together: true });
  const settled = async (list: Promise<unknown>[]) => (await Promise.allSettled(list)).map((r) => (r.status === "fulfilled" ? "ok" : (r.reason as { status: number }).status)).sort();
  const FAST = { page: duo.slug, type: "fast" },
    BOTH = { page: duo.slug, type: "both" };
  assert.deepEqual(await settled([1, 2, 3].map(() => request(t.id, FAST, at(20, 10)))), [409, "ok", "ok"]);
  assert.deepEqual(await counts(t.id), { Anna: 1, Ben: 1 });
  // Mixed: a time for both is only there while both are free.
  assert.deepEqual(await settled([request(both.id, BOTH, at(20, 12)), request(both.id, BOTH, at(20, 12))]), [409, "ok"]);
  await request(t.id, FAST, at(20, 14));
  assert.ok((await slots(FAST, 20)).includes(at(20, 14)) && !(await slots(BOTH, 20)).includes(at(20, 14)));
  await act(olga, { action: "appointments.teamDelete", teamId: duo.id });
  await run("DELETE FROM sched_meetings");
  await run("DELETE FROM appt_bookings");
  await mails();
});

test("together: everyone has it, moving needs all, cancelling frees all; nobody is named before", async () => {
  const board = await team("Board", [anna, ben]);
  const t = await type(board.id, "review", { together: true });
  const REVIEW = { page: board.slug, type: "review" };
  // Nothing about the members in what the public gets.
  const pub = JSON.stringify([await book.bookingPage(board.slug), await book.bookingOffer(board.slug, "review", NOW)]);
  for (const u of [anna, ben]) for (const x of [u.id, u.name, u.email]) assert.ok(!pub.includes(x!), x!);
  assert.equal((await book.bookingPage(board.slug))!.people, undefined);
  await act(olga, { action: "appointments.team", teamId: board.id, people: true });
  await run("UPDATE users SET avatar='0123456789abcdef' WHERE id=?", anna.id);
  await run("INSERT INTO user_avatars(user_id,mime,data) VALUES(?,?,?)", anna.id, "image/png", Buffer.from([1, 2, 3]));
  assert.deepEqual((await book.bookingPage(board.slug))!.people, [{ name: "Anna", picture: "0123456789abcdef" }, { name: "Ben", picture: null }]);
  assert.equal((await book.personPicture(board.slug, "0123456789abcdef", "", NOW)).mime, "image/png");
  await act(olga, { action: "appointments.team", teamId: board.id, people: false });
  await fails(() => book.personPicture(board.slug, "0123456789abcdef", "", NOW), 404);

  await mails();
  await request(t.id, REVIEW, at(23, 10));
  const b = await last();
  const hosts = [b.host_id!, ...(await cohosts(b.id))].sort();
  assert.deepEqual(hosts, [anna.id, ben.id].sort());
  const out = await mails();
  assert.ok([anna, ben].every((u) => (out.some((m) => m.to === u.email))), "both hosts are told");
  const token = tokenIn(out);
  assert.match(out.find((m) => m.to === `guest${n}@example.org`)!.text, /Anna.*Ben|Ben.*Anna/s);
  // Both see it as theirs, the managers without the visitor's address.
  for (const u of [anna, ben]) assert.deepEqual((await ownAppointments(u, wid, NOW)).upcoming.map((x) => x.id), [b.id]);
  const seen = await teamAppointments(olga, board.id, NOW);
  assert.equal(seen.upcoming.length, 1);
  assert.ok(!JSON.stringify(seen).includes(`guest${n}@example.org`));
  // Ben is busy at eleven: no moving there.
  const solo = await team("Solo", [ben]);
  const s = await type(solo.id, "solo");
  await request(s.id, { page: solo.slug, type: "solo" }, at(23, 11));
  assert.ok(!(await book.moveSlots(token, { from: at(23, 0), to: at(24, 0) }, "", NOW)).starts.includes(at(23, 11)));
  await fails(() => book.moveBooking(token, at(23, 11), "", "", NOW), 409);
  await book.moveBooking(token, at(23, 13), "", "", NOW);
  assert.deepEqual([(await one<{ host_id: string }>("SELECT host_id FROM appt_bookings WHERE id=?", b.id))!.host_id, ...(await cohosts(b.id))].sort(), hosts);
  await book.cancelBooking(token, "", "", NOW);
  assert.ok((await slots(REVIEW, 23)).includes(at(23, 13)));
  for (const x of [board, solo]) await act(olga, { action: "appointments.teamDelete", teamId: x.id });
  await run("DELETE FROM sched_meetings");
  await run("DELETE FROM appt_bookings");
  await mails();
});

test("a calendar that is not reached: in turn its member drops out, together nothing goes – and nobody is told whose", async () => {
  const crew = await team("Crew", [anna, ben]);
  const turn = await type(crew.id, "turn"),
    all2 = await type(crew.id, "all", { together: true });
  const cid = id();
  await run("INSERT INTO calendar_connections(id,user_id,provider,account,refresh_token,created_at) VALUES(?,?,'google','a@gmail.test','x',?)", cid, anna.id, NOW);
  await run("INSERT INTO appt_calendars(id,connection_id,calendar_id,name,busy,fresh_at,created_at) VALUES(?,?,'main','Private',1,?,?)", id(), cid, NOW - 5 * HOUR, NOW);
  const TURN = { page: crew.slug, type: "turn" };
  assert.ok((await slots(TURN, 20)).length > 0);
  await fails(() => slots({ page: crew.slug, type: "all" }, 20), 503);
  await request(turn.id, TURN, at(20, 10));
  const booking = await last();
  assert.equal(booking.host_id, ben.id);
  await fails(() => request(all2.id, { page: crew.slug, type: "all" }, at(20, 12)), 503);
  // Anna cannot take it over, the reason is not said; nor in the settings.
  await fails(() => act(olga, { action: "appointments.host", bookingId: booking.id, to: anna.id }), 409, /^Dieses Mitglied kann den Termin nicht übernehmen\.$/);
  await fails(() => act(olga, { action: "appointments.host", bookingId: booking.id }), 409, /^Gerade kann niemand sonst/);
  assert.doesNotMatch(JSON.stringify(await teamAppointments(olga, crew.id, NOW)), /Private|failing|gmail|calendars/);
  await run("DELETE FROM calendar_connections WHERE id=?", cid);
  // Busy only by the live answer: the other one gets it.
  const off = registerCalendarCheck(async (who) => who !== ben.id);
  await request(turn.id, TURN, at(21, 10));
  assert.equal((await last()).host_id, anna.id);
  off();
  await act(olga, { action: "appointments.teamDelete", teamId: crew.id });
  await run("DELETE FROM sched_meetings");
  await run("DELETE FROM appt_bookings");
  await mails();
});

test("confirming later: busy meanwhile, so another free member takes it", async () => {
  const late = await team("Late", [anna, ben]);
  const t = await type(late.id, "held", { confirm: true });
  await mails();
  await request(t.id, { page: late.slug, type: "held" }, at(20, 10));
  const held = await last();
  const token = tokenIn(await mails());
  const off = registerCalendarCheck(async (who) => who !== held.host_id);
  await book.confirmBooking(token, "", NOW + MINUTE);
  off();
  const b = await last();
  assert.ok(b.meeting_id && b.host_id !== held.host_id);
  await act(olga, { action: "appointments.teamDelete", teamId: late.id });
  await run("DELETE FROM sched_meetings");
  await run("DELETE FROM appt_bookings");
  await mails();
});

test("handing over: the same event for the visitor, only to who agreed and is free", async () => {
  const desk = await team("Desk", [anna, ben]);
  const t = await type(desk.id, "desk", { hosts: [{ id: anna.id, priority: 2 }, { id: ben.id }] });
  await mails();
  await request(t.id, { page: desk.slug, type: "desk" }, at(20, 10));
  const b = await last();
  assert.equal(b.host_id, anna.id);
  const before = (await mails(`guest${n}@example.org`)).find((m) => m.icalEvent)!.icalEvent!.content;
  const uid = /UID:(.+)/.exec(before)![1],
    seq = (x: string) => Number(/SEQUENCE:(\d+)/.exec(x)![1]);
  // Cem is not on the page, Dora is nobody here.
  await fails(() => act(anna, { action: "appointments.host", bookingId: b.id, to: cem.id }), 400);
  await fails(() => act(dora, { action: "appointments.host", bookingId: b.id, to: ben.id }), 404);
  assert.deepEqual((await ownAppointments(anna, wid, NOW)).upcoming[0].team!.others.map((x) => x.name), ["Ben"]);
  assert.deepEqual(await act(anna, { action: "appointments.host", bookingId: b.id, to: ben.id }), { ok: true, host: { id: ben.id, name: "Ben" } });
  const out = await mails();
  const visitor = out.filter((m) => m.to === `guest${n}@example.org`);
  assert.equal(visitor.length, 1);
  const after = visitor[0].icalEvent!;
  assert.equal(after.method, "REQUEST");
  assert.equal(/UID:(.+)/.exec(after.content)![1], uid);
  assert.ok(seq(after.content) > seq(before));
  assert.match(visitor[0].text, /Ben/);
  assert.equal((await one<{ organizer_id: string }>("SELECT organizer_id FROM sched_meetings WHERE id=?", b.meeting_id))!.organizer_id, ben.id);
  // It takes Ben's time now, not Anna's.
  assert.equal((await ownAppointments(anna, wid, NOW)).upcoming.length, 0);
  // Back again by the manager, who is free next.
  assert.equal((await act(olga, { action: "appointments.host", bookingId: b.id })).host.name, "Anna");
  await act(olga, { action: "appointments.teamDelete", teamId: desk.id });
  await run("DELETE FROM sched_meetings");
  await run("DELETE FROM appt_bookings");
  await mails();
});

test("one-time links and a type only by link work for a team", async () => {
  const guild = await team("Guild", [anna, ben]);
  const t = await type(guild.id, "secret", { enabled: "link", together: true });
  assert.equal(await book.bookingOffer(guild.slug, "secret", NOW), null);
  const link = (await act(olga, { action: "appointments.link", typeId: t.id })).url.split("/book/link/")[1];
  assert.equal((await book.linkOffer(link, NOW))!.page.name, "Guild");
  assert.equal((await request(t.id, { link }, at(20, 10))).state, "confirmed");
  await fails(() => request(t.id, { link }, at(20, 12)), 404);
  assert.equal((await teamAppointments(olga, guild.id, NOW)).links.length, 1);
  await act(olga, { action: "appointments.teamDelete", teamId: guild.id });
  await run("DELETE FROM sched_meetings");
  await run("DELETE FROM appt_bookings");
  await mails();
});

test("a member leaves: bookings go on with the team, its numbers stay; accounts merge", async () => {
  const shop = await team("Shop", [anna, ben, cem]);
  const turn = await type(shop.id, "one", { hosts: [{ id: cem.id, priority: 2 }, { id: anna.id, priority: 0 }] }),
    both = await type(shop.id, "two", { together: true, hosts: [{ id: cem.id }, { id: ben.id }] });
  const ONE = { page: shop.slug, type: "one" };
  await request(turn.id, ONE, at(14, 10));
  const past = await last();
  await request(turn.id, ONE, at(20, 10));
  const next = await last();
  await request(both.id, { page: shop.slug, type: "two" }, at(21, 10));
  const pair = await last();
  // At this time Cem alone was free.
  await request(turn.id, ONE, at(22, 10));
  const alone = await last();
  const blocker = await team("Blocker", [anna, ben]);
  const bt = await type(blocker.id, "block", { together: true });
  await request(bt.id, { page: blocker.slug, type: "block" }, at(22, 10));
  assert.ok([past, next, alone].every((b) => b.host_id === cem.id));
  const soon = at(15, 12);
  mock.timers.setTime(soon);
  await setNoShow(cem, { bookingId: past.id, noShow: true }, soon);
  const total = JSON.stringify((await teamAppointments(olga, shop.id, soon)).numbers);
  assert.equal((await exportAppointments(cem, wid))!.teams!.length, 1);
  await mails();

  await endAppointments({ userId: cem.id, workspaceId: wid }, soon);
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, cem.id);
  const row = async (b: { id: string }) => (await one<{ host_id: string | null; state: string }>("SELECT host_id,state FROM appt_bookings WHERE id=?", b.id))!;
  assert.deepEqual({ ...(await row(past)) }, { host_id: null, state: "confirmed" });
  assert.ok([anna.id, ben.id].includes((await row(next)).host_id!));
  // Together the others keep it.
  assert.deepEqual([(await row(pair)).host_id, await cohosts(pair.id)], [ben.id, []]);
  assert.equal((await row(alone)).state, "cancelled");
  const cancelled = (await mails()).find((m) => m.subject.startsWith("Cancelled") || m.subject.startsWith("Canceled"));
  // The others are still there: where to book again.
  assert.ok(cancelled?.text.includes(`/book/${shop.slug}/one`));
  const members = (await teamAppointments(olga, shop.id, soon)).members.map((m) => m.name);
  assert.deepEqual(members, ["Anna", "Ben"]);
  const numbers = (await teamAppointments(olga, shop.id, soon)).numbers;
  assert.equal(numbers.reduce((s, x) => s + x.noShows, 0), 1);
  assert.equal(numbers.reduce((s, x) => s + x.bookings, 0), (JSON.parse(total) as { bookings: number }[]).reduce((s, x) => s + x.bookings, 0));

  // Two accounts of one person: both hosts of the same booking, one asked.
  await request(bt.id, { page: blocker.slug, type: "block" }, at(23, 15), soon);
  const shared = await last();
  await act(olga, { action: "appointments.teamMember", teamId: shop.id, userId: anna.id, manages: true });
  await run("DELETE FROM appt_hosts WHERE user_id=?", anna.id);
  await mergeAppointments(anna.id, ben.id);
  await run("UPDATE appt_bookings SET host_id=? WHERE host_id=?", ben.id, anna.id);
  await run("UPDATE appt_booking_hosts SET user_id=? WHERE user_id=?", ben.id, anna.id);
  assert.deepEqual([(await row(shared)).host_id, await cohosts(shared.id)], [ben.id, []]);
  assert.deepEqual((await teamAppointments(olga, shop.id, soon)).members.map((m) => [m.name, m.agreed, m.manages]), [["Ben", true, true]]);
});

test("the last member leaves the team: the cancellation has no link to a page that is gone", async () => {
  const solo = await team("Solo", [dora]);
  const only = await type(solo.id, "solo", {});
  await request(only.id, { page: solo.slug, type: "solo" }, at(29, 10), at(15, 12));
  const booked = await last();
  await mails();
  await endAppointments({ userId: dora.id, workspaceId: wid }, at(15, 12));
  assert.equal((await one<{ state: string }>("SELECT state FROM appt_bookings WHERE id=?", booked.id))!.state, "cancelled");
  const mail = (await mails()).find((m) => /^Cancell?ed/.test(m.subject))!;
  assert.ok(mail);
  assert.deepEqual((await book.bookingPage(solo.slug))?.types, []);
  assert.doesNotMatch(mail.text, /\/book\//);
});
