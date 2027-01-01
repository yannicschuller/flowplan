// The additions to the booking pages (#1667) with the database: links for a
// single booking, what a visitor sees afterwards, what a link fills in, "did
// not show up", the e-mails afterwards and the numbers. The clock is given
// (a Monday in 2031), mail goes to a local sender.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
import { solveChallenge } from "./helpers/form-proof";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-appt-extras-"));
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
const { createLink, deleteLink } = await import("../lib/appointments/one-time");
const { setNoShow } = await import("../lib/appointments/afterwards");
const { appointmentsRound } = await import("../lib/appointments/rounds");
const { cancelMeeting } = await import("../lib/scheduling/meetings");
const { withContentLocale } = await import("../lib/content-locale");
const { onwardUrl, textParts } = await import("../lib/appointments/links");
const { prefillOf } = await import("../lib/appointments/prefill");

type Mail = { to: string; subject: string; text: string; html: string };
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
const fails = async (fn: () => unknown, status: number) => assert.rejects(async () => fn(), (e: { status?: number; name?: string }) => e.status === status || (status === 400 && e.name === "ZodError"));
const act = async (who: Identity, body: Record<string, unknown>): Promise<any> => await command(who, body);

const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR;
const NOW = Date.UTC(2031, 0, 13, 7); // Monday, 08:00 in Berlin
const at = (day: number, hour: number) => Date.UTC(2031, 0, day, hour - 1); // Berlin time, January
const anna = await user("Anna"),
  ben = await user("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await act(anna, { action: "workspace.modules", workspaceId: wid, turnOn: ["scheduling", "appointments"] });
const weekly = Object.fromEntries(["1", "2", "3", "4", "5"].map((d) => [d, [["09:00", "17:00"]]]));
const make = async (slug: string, over: Record<string, unknown>): Promise<string> =>
  (await act(anna, { action: "appointments.create", workspaceId: wid, name: slug, slug, timeZone: "Europe/Berlin", weekly, notice: 0, reminders: [], place: { kind: "address", value: "Main Street 1" }, ...over })).id;
const visit = await make("visit", {}),
  direct = await make("direct", { confirm: false });
await act(anna, { action: "appointments.page", workspaceId: wid, slug: "anna", enabled: true });

let n = 0;
const request = (typeId: string, where: Record<string, unknown>, start: number, now = NOW, over: Record<string, unknown> = {}) => {
  const { challenge, difficulty } = issueChallenge(`book:${typeId}`, now - 5000);
  n++;
  return withContentLocale("en", async () => await book.requestBooking({ ...where, start, name: `Guest ${n}`, email: `guest${n}@example.org`, timeZone: "Europe/Berlin", proof: { challenge, nonce: solveChallenge(challenge, difficulty) }, ...over }, "", now));
};
const DIRECT = { page: "anna", type: "direct" };
const tokenOf = async () => decodeURIComponent(/\/book\/m\/([^\s"<]+)/.exec((await mails()).find((m) => m.text.includes("/book/m/"))!.text)![1]);
const linkToken = (url: string) => url.split("/book/link/")[1];
const own = async (now = NOW) => await ownAppointments(anna, wid, now);
const answer = async (link: string, now = NOW) => await book.bookingSlots({ link }, { from: now, to: now + DAY }, "", now).then(() => "ok", (e) => `${e.status} ${e.message}`);

test("only by one-time link: no public address, moving and cancelling go on, no button to book again", async () => {
  const typeId = await make("interview", { enabled: "link", confirm: false, noShowMail: { on: true, text: "" } });
  const INTERVIEW = { page: "anna", type: "interview" };
  assert.equal((await own()).types.find((x) => x.id === typeId)!.enabled, "link");
  assert.ok(!(await book.bookingPage("anna"))!.types.some((x) => x.slug === "interview"));
  assert.equal(await book.bookingOffer("anna", "interview", NOW), null);
  // The same answer as for an address that never was.
  const said = async (where: Record<string, unknown>) => await book.bookingSlots(where, { from: NOW, to: NOW + DAY }, "", NOW).then(() => "ok", (e) => `${e.status} ${e.message}`);
  assert.equal(await said(INTERVIEW), await said({ page: "anna", type: "never" }));
  await fails(() => book.bookingChallenge(INTERVIEW, "", NOW), 404);
  await fails(() => request(typeId, INTERVIEW, at(29, 10)), 404);

  const link = linkToken((await createLink(anna, { typeId }, NOW)).url);
  assert.equal((await book.linkOffer(link, NOW))!.type.name, "interview");
  await mails();
  assert.equal((await request(typeId, { link }, at(29, 10))).state, "confirmed");
  const token = await tokenOf();
  await book.moveBooking(token, at(29, 11), "", "", NOW);
  assert.equal((await book.publicBooking(token, "", NOW)).again, null);
  await mails();
  // Not shown up: the e-mail goes out, without an address to book at.
  const b = await one<{ id: string }>("SELECT id FROM appt_bookings WHERE type_id=? AND state='confirmed'", typeId);
  await setNoShow(anna, { bookingId: b!.id, noShow: true }, at(29, 12));
  await appointmentsRound(at(29, 12) + 11 * MINUTE);
  const missed = (await mails()).find((m) => m.subject.startsWith("Missed"))!;
  assert.doesNotMatch(missed.text, /\/book\/|new time/);
  await setNoShow(anna, { bookingId: b!.id, noShow: false }, at(29, 12) + 12 * MINUTE);
  await book.cancelBooking(token, "", "", NOW);
  const cancelled = (await mails()).find((m) => m.subject.startsWith("Cancelled") && m.to.startsWith("guest"))!;
  assert.doesNotMatch(cancelled.text, /\/book\//);

  // The page as a whole is off: one-time links are off, too.
  await act(anna, { action: "appointments.page", workspaceId: wid, enabled: false });
  assert.match(await answer(link), /^404/);
  await act(anna, { action: "appointments.page", workspaceId: wid, enabled: true });
  assert.equal(await answer(link), "ok");
  // Off is off for links as well; on lists it.
  await act(anna, { action: "appointments.update", typeId, enabled: false });
  assert.match(await answer(link), /^404/);
  await act(anna, { action: "appointments.update", typeId, enabled: true });
  assert.equal(await said(INTERVIEW), "ok");
  // Other changes leave it as it is.
  await act(anna, { action: "appointments.update", typeId, enabled: "link" });
  assert.equal((await act(anna, { action: "appointments.update", typeId, duration: 45 })).enabled, "link");
  await fails(() => act(anna, { action: "appointments.update", typeId, enabled: "never" }), 400);
  await act(anna, { action: "appointments.delete", typeId });
});

test("a one-time link: held, used, free again after a cancellation, over", async () => {
  const made = await createLink(anna, { typeId: visit, note: "For Eve" }, NOW);
  const link = linkToken(made.url);
  assert.ok(made.url.startsWith("https://flowplan.example.test/book/link/"));
  assert.equal(made.expires, NOW + 30 * DAY, "30 days by default");
  // Only a hash is stored, and nothing gives the address again.
  assert.ok(!JSON.stringify([await all("SELECT * FROM appt_links"), await own()]).includes(link));
  assert.equal((await book.linkOffer(link, NOW))!.type.slug, "visit");
  assert.equal(await answer(link), "ok");
  const never = await answer("x".repeat(43));
  assert.match(never, /^404/);

  assert.deepEqual(await request(visit, { link }, at(14, 10)), { state: "held" });
  const first = await tokenOf();
  assert.equal((await own()).links[0].state, "held");
  assert.equal(await answer(link), never, "held: a second person cannot book");
  assert.equal(await book.linkOffer(link, NOW), null);
  await fails(() => request(visit, { link }, at(14, 12)), 404);

  await book.confirmBooking(first, "", NOW);
  assert.equal((await own()).links[0].state, "used");
  assert.equal(await answer(link), never);
  // Moving it changes nothing about the link.
  await book.moveBooking(first, at(15, 10), "", "", NOW);
  assert.equal(await answer(link), never);

  await book.cancelBooking(first, "", "", NOW);
  assert.equal(await answer(link), "ok", "free again");
  assert.equal(await answer(link, made.expires), never, "until its end");
});

test("a held time that ran out frees the link; its late click cannot use it twice", async () => {
  const link = linkToken((await createLink(anna, { typeId: visit, days: 1 }, NOW)).url);
  await mails();
  await request(visit, { link }, at(16, 10));
  const slow = await tokenOf();
  const later = NOW + 16 * MINUTE;
  await request(visit, { link }, at(16, 12), later);
  const quick = await tokenOf();
  await book.confirmBooking(quick, "", later);
  // The first one's click, begun just before its time was up.
  await fails(() => book.confirmBooking(slow, "", NOW + 14 * MINUTE), 410);
  assert.equal((await all("SELECT id FROM appt_bookings WHERE state='confirmed' AND starts_at IN (?,?)", at(16, 10), at(16, 12))).length, 1);
});

test("two at once: one of them gets the link", async () => {
  const link = linkToken((await createLink(anna, { typeId: visit }, NOW)).url);
  const results = await Promise.allSettled([request(visit, { link }, at(17, 10)), request(visit, { link }, at(17, 14))]);
  assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
});

test("withdrawing: only one's own, a held time is free again, bookings stay", async () => {
  const { id: linkId, url } = await createLink(anna, { typeId: visit }, NOW);
  const link = linkToken(url);
  await mails();
  await request(visit, { link }, at(20, 10));
  const held = await tokenOf();
  await fails(() => deleteLink(ben, { linkId }), 404);
  await fails(() => createLink(ben, { typeId: visit }, NOW), 404);
  await fails(() => createLink(anna, { typeId: visit, days: 366 }, NOW), 400);
  await deleteLink(anna, { linkId });
  assert.match(await answer(link), /^404/);
  await fails(() => book.confirmBooking(held, "", NOW), 404);

  const used = await createLink(anna, { typeId: direct }, NOW);
  await request(direct, { link: linkToken(used.url) }, at(20, 12));
  await deleteLink(anna, { linkId: used.id });
  assert.ok(await one("SELECT 1 FROM appt_bookings WHERE starts_at=? AND state='confirmed' AND link_id IS NULL", at(20, 12)));
});

test("a retried command does not store the link's address", () => {
  const source = readFileSync(new URL("../lib/idempotency.ts", import.meta.url), "utf8");
  assert.match(source, /secretActions = new Set\(\[[^\]]*"appointments\.link"/);
});

test("after booking: a text or an https address, only once it is firm", async () => {
  await act(anna, { action: "appointments.update", typeId: visit, after: { kind: "text", text: "See [the map](https://example.org/map)" } });
  assert.ok(!JSON.stringify(await book.bookingOffer("anna", "visit", NOW)).includes("the map"), "not before");
  await mails();
  assert.deepEqual(await request(visit, { page: "anna", type: "visit" }, at(21, 10)), { state: "held" });
  const token = await tokenOf();
  assert.equal((await book.publicBooking(token, "", NOW)).after, undefined);
  assert.deepEqual((await book.confirmBooking(token, "", NOW)).after, { text: "See [the map](https://example.org/map)" });

  await act(anna, { action: "appointments.update", typeId: direct, after: { kind: "redirect", url: "https://example.org/thanks" } });
  // Whatever a request claims, the address is the type's.
  assert.deepEqual(await request(direct, DIRECT, at(21, 12), NOW, { after: { url: "https://evil.example" }, url: "https://evil.example" }), { state: "confirmed", after: { url: "https://example.org/thanks" } });
  for (const url of ["http://example.org", "javascript:alert(1)", "//example.org", "https://user:pw@example.org", "https:\\\\example.org", "https://localhost", ""]) {
    assert.equal(onwardUrl(url), null, url);
    await fails(() => act(anna, { action: "appointments.update", typeId: direct, after: { kind: "redirect", url } }), 400);
  }
});

test("links in one's own text", () => {
  assert.deepEqual(textParts("Go to https://a.example/x. Or [here](http://b.example)!"), ["Go to ", { label: "https://a.example/x", url: "https://a.example/x" }, ". Or ", { label: "here", url: "http://b.example" }, "!"]);
  assert.deepEqual(textParts("[x](javascript:alert(1)) <b>"), ["[x](javascript:alert(1)) <b>"]);
});

test("filled in by the link: only what the fields would take", () => {
  const offer = {
    asksPhone: true,
    questions: [
      { id: "a", label: "Topic", kind: "short" as const, required: true, options: [] },
      { id: "b", label: "Size", kind: "choice" as const, required: false, options: ["S", "M"] },
      { id: "c", label: "More", kind: "long" as const, required: false, options: [] },
    ],
  };
  assert.deepEqual(prefillOf("#name=Eva%20%0AGast&email=eva@example.org&phone=%2B49%2030%20123&q1=A+boat&q2=M&q3=One%0D%0ATwo&q4=x", offer), {
    name: "Eva Gast",
    email: "eva@example.org",
    answers: { "visitor-phone": "+49 30 123", a: "A boat", b: "M", c: "One\nTwo" },
  });
  assert.deepEqual(prefillOf("#phone=abc&q2=XXL&__proto__=x", offer), { name: "", email: "", answers: {} });
  // A wrong address stays empty.
  for (const wrong of ["eva", "eva@", "eva@example", "eva@example..org", "a b@example.org"]) assert.equal(prefillOf(`#email=${encodeURIComponent(wrong)}`, offer).email, "", wrong);
  assert.equal(prefillOf(`#name=${"x".repeat(500)}`, offer).name.length, 120);
});

test("did not show up: only when it is over, with undo and one e-mail", async () => {
  await act(anna, { action: "appointments.update", typeId: direct, after: { kind: "none" }, noShowMail: { on: true, text: "Try again: https://example.org/again" } });
  const start = at(22, 10),
    over = start + HOUR;
  await request(direct, DIRECT, start);
  const guest = `guest${n}@example.org`;
  const b = await one<{ id: string }>("SELECT id FROM appt_bookings WHERE starts_at=? AND state='confirmed'", start);
  const mark = async (noShow: boolean, now: number, who = anna) => await setNoShow(who, { bookingId: b!.id, noShow }, now);
  await fails(() => mark(true, start), 409);
  await fails(() => mark(true, over, ben), 404);
  assert.equal((await mark(true, over)).mailAt, over + 10 * MINUTE);
  assert.deepEqual((await own(over)).past.find((x) => x.id === b!.id), { id: b!.id, type: "direct", name: `Guest ${n}`, start, end: start + 30 * MINUTE, noShow: true, mailAt: over + 10 * MINUTE });
  // Undone in time: no e-mail.
  await mark(false, over + 5 * MINUTE);
  await mails();
  await appointmentsRound(over + 20 * MINUTE);
  assert.equal((await mails(guest)).length, 0);
  // Marked again: one, and never another.
  await mark(true, over + HOUR);
  await appointmentsRound(over + HOUR + 10 * MINUTE);
  const [mail, ...more] = await mails(guest);
  assert.equal(more.length, 0);
  assert.equal(mail.subject, "Missed: direct");
  assert.match(mail.html, /<a href="https:\/\/example\.org\/again"/);
  assert.match(mail.text, /https:\/\/flowplan\.example\.test\/book\/anna\/direct/);
  await mark(false, over + 2 * HOUR);
  assert.equal((await mark(true, over + 3 * HOUR)).mailAt, null);
  await appointmentsRound(over + 4 * HOUR);
  assert.equal((await mails(guest)).length, 0);
});

test("thank you: off by default, once, not after a cancellation, a no-show or without the visitor", async () => {
  const plain = at(23, 9);
  await request(direct, DIRECT, plain);
  await act(anna, { action: "appointments.update", typeId: direct, noShowMail: { on: false }, thanksMail: { on: true, minutes: 60, text: "" } });
  const starts = [at(23, 10), at(23, 11), at(23, 12), at(23, 13)];
  const guests: string[] = [];
  for (const s of starts) {
    await request(direct, DIRECT, s);
    guests.push(`guest${n}@example.org`);
  }
  const byStart = async (s: number) => (await one<{ id: string; meeting_id: string }>("SELECT id,meeting_id FROM appt_bookings WHERE starts_at=? AND state='confirmed'", s))!;
  await cancelMeeting(anna, { meetingId: (await byStart(starts[1])).meeting_id }, NOW);
  await setNoShow(anna, { bookingId: (await byStart(starts[2])).id, noShow: true }, at(23, 13));
  await run("DELETE FROM appt_visitors WHERE booking_id=?", (await byStart(starts[3])).id);
  await mails();
  await appointmentsRound(at(23, 11) + 29 * MINUTE);
  assert.equal((await mails()).length, 0, "an hour after the end, not before");
  await Promise.all([appointmentsRound(at(23, 16)), appointmentsRound(at(23, 16))]);
  await appointmentsRound(at(23, 17));
  const got = await mails();
  assert.deepEqual(got.map((m) => [m.to, m.subject]), [[guests[0], "Thank you for your appointment: direct"]], "not the one booked before it was switched on either");
  // Days late, it stays away.
  await request(direct, DIRECT, at(24, 10));
  await mails();
  await appointmentsRound(at(27, 10));
  assert.equal((await mails()).length, 0);
  // Switched off meanwhile.
  await request(direct, DIRECT, at(28, 10));
  await act(anna, { action: "appointments.update", typeId: direct, thanksMail: { on: false } });
  await mails();
  await appointmentsRound(at(28, 12));
  assert.equal((await mails()).length, 0);
});

test("the numbers count one's own bookings and survive the visitors' details", async () => {
  const now = at(31, 9);
  const of = async (when: number) => (await own(when)).numbers.find((x) => x.typeId === direct && x.month === "2031-01")!;
  const before = await of(now);
  assert.equal(before.noShows, 2);
  assert.equal(before.cancellations, 1);
  await request(direct, DIRECT, at(31, 15), now);
  const token = await tokenOf();
  await book.moveBooking(token, at(31, 16), "", "", now);
  assert.deepEqual(await of(now), { ...before, bookings: before.bookings + 1, moves: before.moves + 1 });
  const held = await request(visit, { page: "anna", type: "visit" }, at(31, 11), now);
  assert.equal(held.state, "held");
  // Tidied away after it was over: no cancellation.
  const last = (await one<{ meeting_id: string }>("SELECT meeting_id FROM appt_bookings WHERE starts_at=?", at(31, 16)))!;
  await cancelMeeting(anna, { meetingId: last.meeting_id }, at(31, 18));
  assert.equal((await of(at(31, 18))).cancellations, before.cancellations);

  const later = at(31, 18) + 50 * DAY;
  await appointmentsRound(later);
  assert.equal((await all("SELECT 1 FROM appt_visitors")).length, 0);
  const after = await of(later);
  assert.deepEqual({ ...after }, { ...before, bookings: before.bookings + 1, moves: before.moves + 1 });
  assert.deepEqual(Object.keys(after).sort(), ["bookings", "cancellations", "month", "moves", "noShows", "type", "typeId"]);
  assert.equal((await own(later)).past.length, 0);
  assert.deepEqual((await own(later)).links, [], "ended links are gone, too");
  const { bookings } = (await exportAppointments(anna, wid))!;
  assert.equal(bookings.filter((b) => b.didNotShowUp).length, 2);
  // A deleted type keeps its line under the name its bookings had.
  await act(anna, { action: "appointments.delete", typeId: direct });
  assert.equal((await own(later)).numbers.find((x) => x.type === "direct")!.bookings, after.bookings);
  assert.deepEqual((await ownAppointments(ben, wid, later)).numbers, []);
});
