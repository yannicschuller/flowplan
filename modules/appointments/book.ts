// Booking an appointment without an account (#1655): the page's data, its
// free times, choosing one, making it firm, moving and cancelling it.
// app/api/book/[...path]/handler.ts and the pages under /book call these.
//
//   chosen  → held for 15 minutes, a mail with a link goes out
//   the link's page, a click on "Confirm" → firm: a scheduled meeting of
//           the member (modules/calls/meetings.ts) with the visitor as the
//           invited address (a type may skip the click)
//
// Reading never changes anything: mail filters open links. What a visitor
// learns is what the page shows and which times are free – never why one is
// not, nor anything about other bookings. Limits per address (hashed, in
// memory only), per type and per e-mail address; no cookie. No request to
// another server runs inside a transaction (./free.ts).
//
// A team's type (#1656) is booked with all of its hosts together, or with
// the next free one in turn (./hosts.ts): chosen when the time is held, and
// again if they are busy by the time it is confirmed.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { allow, mailAllowed } from "@/modules/platform/action-limits";
import { HttpError } from "@/modules/platform/http-error";
import { contentLocale } from "@/modules/platform/content-locale";
import { all, id as newId, one, run, sql, transaction } from "@/modules/platform/db";
import { validZone } from "@/modules/shared/date-values";
import { MIN_ANSWER_MS, POW_FAILED, TOO_FAST, issueChallenge, proofSchema, readChallenge, solves, takeChallenge } from "@/modules/forms/form-protection";
import { cancelMeeting, createMeeting, meetingRow, updateMeeting } from "@/modules/calls/meetings";
import { localToMs, msToLocal } from "@/modules/shared/time";
import { readToken } from "@/modules/calls/tokens";
import { RoomError } from "@/modules/rooms/store";
import { HOLD_MS, asksPhone, readAnswers, type PlaceKind, type Question, type TypeConfig } from "./config";
import { noteEntry } from "./entries";
import { bookingMade } from "./events";
import { onwardUrl } from "./links";
import { linkFree, offerOfLink } from "./one-time";
import type { AfterBooking } from "./shared";
import { TAKEN, inTurn, listedTimes, lockTurn, type Asked } from "./free";
import { chosenHosts, setHosts } from "./hosts";
import { hostName, mailHold } from "./mails";
import { meetingTitle } from "./rounds";
import { TYPE_LISTED, bookingById, callsWork, hostsOf, identityOf, offerAt, offerOfType, placeOf, publicPageOf, type Booking, type Offer } from "./store";

const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR;
export const BOOKING_TEXTS = {
  gone: "Diese Buchungsseite gibt es nicht (mehr).",
  used: "Dieser Link ist gerade nicht zum Buchen da. Vielleicht wurde er schon benutzt oder ist abgelaufen.",
  link: "Dieser Link ist ungültig oder abgelaufen.",
  many: "Zu viele Anfragen. Bitte versuche es in ein paar Minuten noch einmal.",
  busy: "Hier wird gerade sehr viel gebucht. Bitte versuche es später noch einmal.",
  expired: "Die 15 Minuten sind vorbei. Bitte wähle noch einmal eine Zeit.",
  over: "Dieser Termin ist schon vorbei.",
  fixed: "Dieser Termin lässt sich gerade nicht verschieben. Sag ihn ab oder melde dich direkt.",
};
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};
// `address`: ipKey() of the request, "" when unknown.
const limit = (key: string, address: string, max: number, windowMs: number, now: number) => {
  if (address && !allow(`${key}:${address}`, max, windowMs, now)) fail(429, BOOKING_TEXTS.many);
};
// An open type by its address or by a one-time link (#1667).
type Where = { page?: unknown; type?: unknown; link?: unknown };
async function offerFor(w: Where, now: number): Promise<Offer & { linkId?: string }> {
  if (w.link) return (await offerOfLink(w.link, now)) ?? fail(404, BOOKING_TEXTS.used);
  return (await offerAt(String(w.page ?? ""), String(w.type ?? ""))) ?? fail(404, BOOKING_TEXTS.gone);
}
const asked = (o: Offer): Asked => ({ hostIds: o.hosts.map((h) => h.id), every: o.together || !o.team, workspaceId: o.page.workspace_id, typeId: o.type.id, team: o.team, config: o.config });

// ---- The pages ----

export type PublicType = { slug: string; name: string; description: string; color: string; duration: number; place: PlaceKind };
// A team's members, only where its page shows them. `picture`: the version of
// their picture (GET /api/book/picture), nothing else about them.
export type PublicPerson = { name: string; picture: string | null };
export type PublicBookingPage = { slug: string; name: string; intro: string; types: PublicType[]; people?: PublicPerson[] };
// `kept`: name, address and number go into a database of the host's (#1657);
// by the type's settings alone, never by who the visitor is.
export type PublicOffer = { page: { slug: string; name: string }; type: PublicType; questions: Question[]; asksPhone: boolean; confirm: boolean; kept: boolean; timeZone: string; lastDay: number; people?: PublicPerson[]; together?: boolean };
const typeView = (type: Offer["type"], c: TypeConfig): PublicType => ({ slug: type.slug, name: type.name, description: c.description, color: c.color, duration: c.duration, place: c.place.kind });

export async function bookingPage(slug: string): Promise<PublicBookingPage | null> {
  const open = await publicPageOf(slug);
  return open && { slug, name: open.name, intro: open.page.intro, types: open.types.map((t) => typeView(t.type, t.config)), ...(await shownPeople(open.page, open.types)) };
}
async function shownPeople(page: Offer["page"], offers: Offer[]): Promise<{ people?: PublicPerson[] }> {
  if (page.user_id || !page.people) return {};
  const ids = [...new Set(offers.flatMap((o) => o.hosts.map((h) => h.id)))];
  const rows = await all<{ name: string; avatar: string | null }>(`SELECT name,avatar FROM users WHERE id IN ${sql.jsonValues()} ORDER BY name,id`, JSON.stringify(ids));
  return { people: rows.map((r) => ({ name: r.name, picture: r.avatar || null })) };
}
// A picture shown on an open team page; anything else is not there.
export async function personPicture(pageSlug: string | null, version: string | null, address: string, now = Date.now()) {
  limit("book-picture", address, 300, 10 * MINUTE, now);
  const open = pageSlug !== null && version !== null && /^[0-9a-f]{16}$/.test(version) ? await publicPageOf(pageSlug) : null;
  // Whoever can be booked there, also through a type only by one-time link.
  const row =
    open && !open.page.user_id && open.page.people
      ? await one<{ mime: string; data: Uint8Array }>("SELECT a.mime,a.data FROM user_avatars a JOIN users u ON u.id=a.user_id AND u.disabled=0 JOIN appt_members m ON m.user_id=u.id AND m.page_id=? AND m.hosts=1 AND m.agreed_at IS NOT NULL WHERE u.avatar=?", open.page.id, version)
      : undefined;
  return row ?? fail(404, BOOKING_TEXTS.gone);
}
export async function bookingOffer(pageSlug: string, typeSlug: string, now = Date.now()): Promise<PublicOffer | null> {
  return await offerView(await offerAt(pageSlug, typeSlug), now);
}
export const linkOffer = async (token: string, now = Date.now()): Promise<PublicOffer | null> => await offerView(await offerOfLink(token, now), now);
async function offerView(o: Offer | null, now: number): Promise<PublicOffer | null> {
  if (!o) return null;
  const c = o.config;
  return { page: { slug: o.page.slug, name: o.name }, type: typeView(o.type, c), questions: c.questions, asksPhone: asksPhone(c), confirm: c.confirm, kept: !!c.contact, timeZone: c.timeZone, lastDay: now + (c.horizon + 1) * DAY, ...(o.team && { ...(await shownPeople(o.page, [o])), together: o.together }) };
}

const span = z.object({ from: z.coerce.number().int().nonnegative(), to: z.coerce.number().int() }).refine((s) => s.to > s.from && s.to - s.from <= 45 * DAY, "Ungültiger Zeitraum.");
export async function bookingSlots(where: Where, range: Parameters<typeof span.parse>[0], address: string, now = Date.now()) {
  limit("book-slots", address, 120, 10 * MINUTE, now);
  const o = await offerFor(where, now);
  const { from, to } = span.parse(range);
  return { starts: await listedTimes(asked(o), from, to, { now }) };
}

// ---- Choosing a time ----

const challengeFor = (typeId: string) => `book:${typeId}`;
export async function bookingChallenge(where: Where, address: string, now = Date.now()) {
  limit("book-challenge", address, 60, 10 * MINUTE, now);
  return issueChallenge(challengeFor((await offerFor(where, now)).type.id), now);
}

const requestInput = z.object({
  page: z.string().max(60).optional(),
  type: z.string().max(60).optional(),
  link: z.string().max(60).optional(),
  start: z.number().int().positive(),
  name: z.string().trim().transform((s) => s.replace(/\s+/g, " ")).pipe(z.string().min(1, "Bitte gib deinen Namen ein.").max(120)),
  email: z.email("Bitte gib eine gültige E-Mail-Adresse ein.").max(254).transform((e) => e.toLowerCase()),
  timeZone: z.string().max(100).refine(validZone, "Ungültige Zeitzone."),
  answers: z.record(z.string().max(60), z.string().max(5000)).default({}),
  proof: z.unknown().optional(),
  website: z.union([z.string().trim(), z.unknown()]).optional(),
});
export type Requested = { state: "held" | "confirmed"; after?: AfterBooking };
// What a visitor gets to see once it is firm: from the type's settings only.
const afterOf = (c: TypeConfig | undefined): AfterBooking => {
  const url = c?.after.kind === "redirect" ? onwardUrl(c.after.url) : null;
  return url ? { url } : c?.after.kind === "text" && c.after.text ? { text: c.after.text } : null;
};
export async function requestBooking(input: Parameters<typeof requestInput.parse>[0], address: string, now = Date.now()): Promise<Requested> {
  const b = requestInput.parse(input);
  limit("book-request", address, 12, HOUR, now);
  const offer = await offerFor(b, now);
  // A field people never see: answered as if it had worked.
  if (b.website) return { state: offer.config.confirm ? "held" : "confirmed" };
  const proof = proofSchema.safeParse(b.proof);
  const challenge = proof.success ? readChallenge(proof.data.challenge, challengeFor(offer.type.id), now) : null;
  if (!proof.success || !challenge || !solves(proof.data.challenge, proof.data.nonce, challenge.d)) return fail(400, POW_FAILED);
  if (now - challenge.t < MIN_ANSWER_MS) fail(429, TOO_FAST);
  const read = readAnswers(offer.config, b.answers);
  if ("error" in read) return fail(400, read.error);
  if (!allow(`book-type:${offer.type.id}`, 60, HOUR, now)) fail(429, BOOKING_TEXTS.busy);
  if (!mailAllowed(b.email)) fail(429, BOOKING_TEXTS.many);

  const id = newId();
  return await inTurn(asked(offer), b.start, { now }, async (mustBeFree) => {
    const o = await offerOfType(offer.type.id);
    // Since a moment ago only by a one-time link?
    if (!o || (!o.team && o.hosts[0].id !== offer.hosts[0].id) || (!offer.linkId && o.type.enabled !== TYPE_LISTED)) return fail(404, BOOKING_TEXTS.gone);
    if (!(await takeChallenge(challenge))) fail(400, POW_FAILED);
    // Asked again: someone else may have used the link meanwhile.
    if (offer.linkId && !(await linkFree(offer.linkId, now))) fail(404, BOOKING_TEXTS.used);
    // Nobody keeps many times to themselves by not clicking.
    const holds = await one<{ n: number }>("SELECT COUNT(*) n FROM appt_bookings b JOIN appt_visitors v ON v.booking_id=b.id WHERE b.type_id=? AND v.email=? AND b.state='held' AND b.hold_until>?", o.type.id, b.email, now);
    if (Number(holds?.n) >= 3) fail(429, BOOKING_TEXTS.many);
    const hosts = await chosenHosts(o, await mustBeFree(asked(o), { now }), now);
    const c = o.config;
    await run(
      `INSERT INTO appt_bookings(id,workspace_id,host_id,type_id,type_name,state,starts_at,ends_at,buffer_before,buffer_after,room_id,place,reminders,nonce,hold_until,since,created_at,link_id,thanks_minutes,team_id)
       VALUES(?,?,?,?,?,'held',?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      o.page.workspace_id,
      hosts[0],
      o.type.id,
      o.type.name,
      b.start,
      b.start + c.duration * MINUTE,
      c.bufferBefore,
      c.bufferAfter,
      c.roomId,
      JSON.stringify(c.place),
      JSON.stringify(c.reminders),
      randomBytes(16).toString("base64url"),
      now + HOLD_MS,
      now,
      now,
      offer.linkId ?? null,
      c.thanksMail.on ? c.thanksMail.minutes : null,
      o.team ? o.page.id : null,
    );
    if (o.team) await setHosts(id, hosts);
    await run("INSERT INTO appt_visitors(booking_id,name,email,time_zone,locale,answers) VALUES(?,?,?,?,?,?)", id, b.name, b.email, b.timeZone, contentLocale(), JSON.stringify(read.answers));
    const booking = (await bookingById(id))!;
    if (c.confirm) await mailHold(booking);
    else await makeFirm(hosts, booking, now, false);
    return c.confirm ? { state: "held" as const } : { state: "confirmed" as const, after: afterOf(c) };
  });
}

// The scheduled meeting of a booking; inside inTurn, once the time is free.
// The first host is its organiser, the others take part. `verified`: the
// visitor opened the link in the e-mail, so the address is theirs.
async function makeFirm(hosts: string[], b: Booking, now: number, verified: boolean) {
  const host = (await identityOf(hosts[0]))!;
  const place = placeOf(b);
  // In the zone the type's times are in. The hour a clock change repeats
  // cannot be written that way the second time: then in UTC.
  const zone = (await offerOfType(b.type_id))?.config.timeZone ?? "UTC";
  const local = msToLocal(b.starts_at, zone);
  const exact = localToMs(local, zone) === b.starts_at;
  try {
    await createMeeting(
      host,
      {
        workspaceId: b.workspace_id,
        title: meetingTitle(b.type_name, b.visitor.name),
        agenda: place.kind === "call" ? "" : place.value,
        start: exact ? local : msToLocal(b.starts_at, "UTC"),
        timeZone: exact ? zone : "UTC",
        duration: Math.round((b.ends_at - b.starts_at) / MINUTE),
        ...(hosts.length > 1 && { members: hosts.slice(1) }),
        emails: [{ email: b.visitor.email, name: b.visitor.name }],
        ...(!!b.room_id && { room: { id: b.room_id } }),
      },
      now,
      {
        attach: async (m) => {
          await noteEntry(b, verified, now);
          await bookingMade(b.id, m.id, now);
        },
        call: place.kind === "call",
      },
    );
  } catch (e) {
    if (e instanceof RoomError) fail(409, TAKEN);
    throw e;
  }
}

// ---- The visitor's link ----

export type BookingState = "held" | "expired" | "confirmed" | "cancelled" | "over";
export type PublicBooking = {
  state: BookingState;
  type: string;
  color: string;
  host: string;
  start: number;
  end: number;
  timeZone: string;
  place: PlaceKind;
  // Where to book again, while that is possible without a new link.
  again: { page: string; type: string } | null;
  canMove: boolean;
  lastDay: number;
  // Only in the answer to the click that made it firm.
  after?: AfterBooking;
};
type Token = Parameters<typeof readToken>[0];
async function byToken(token: Token, now: number) {
  const t = readToken(token, "booking", now);
  const b = t && (await bookingById(t.meeting));
  if (!t || !b || b.nonce !== t.nonce) return fail(404, BOOKING_TEXTS.link);
  return b;
}
const stateOf = (b: Booking, now: number): BookingState =>
  b.state === "cancelled" ? "cancelled" : b.state === "held" ? (Number(b.hold_until) > now ? "held" : "expired") : !b.meeting_id ? "cancelled" : b.ends_at <= now ? "over" : "confirmed";
export async function publicBooking(token: Token, address: string, now = Date.now()): Promise<PublicBooking> {
  limit("book-link", address, 120, 10 * MINUTE, now);
  const b = await byToken(token, now);
  const offer = await offerOfType(b.type_id);
  const state = stateOf(b, now);
  return {
    state,
    type: b.type_name,
    color: offer?.config.color ?? "blue",
    host: await hostName(b),
    start: b.starts_at,
    end: b.ends_at,
    timeZone: b.visitor.time_zone,
    place: placeOf(b).kind,
    again: offer?.type.enabled === TYPE_LISTED ? { page: offer.page.slug, type: offer.type.slug } : null,
    canMove: state === "confirmed" && !!offer && b.starts_at > now,
    lastDay: now + ((offer?.config.horizon ?? 0) + 1) * DAY,
  };
}

// The type's rules with this booking's own length, buffers and room: those
// it was booked with. `hosts`: everyone it is with, all of them free.
function askedFor(o: Offer, b: Booking, hosts: string[], every = true): Asked {
  return {
    hostIds: hosts,
    every,
    workspaceId: b.workspace_id,
    typeId: b.type_id,
    team: o.team,
    config: { ...o.config, duration: Math.round((b.ends_at - b.starts_at) / MINUTE), bufferBefore: b.buffer_before, bufferAfter: b.buffer_after, roomId: b.room_id },
  };
}

export async function confirmBooking(token: Token, address: string, now = Date.now()): Promise<PublicBooking> {
  limit("book-change", address, 30, 10 * MINUTE, now);
  const first = await byToken(token, now);
  if (first.state === "held") {
    if (stateOf(first, now) === "expired") fail(410, BOOKING_TEXTS.expired);
    const offer = await offerOfType(first.type_id);
    if (!offer) return fail(404, BOOKING_TEXTS.gone);
    const firm = async (hosts: string[], every: boolean) => await inTurn(askedFor(offer, first, hosts, every), first.starts_at, { now, except: first, asked: first.created_at }, async (mustBeFree) => {
      const b = await byToken(token, now);
      // Clicked twice: the first click made it firm.
      if (b.state !== "held") return;
      // Its time is up and someone else used the one-time link.
      if (b.link_id && !(await linkFree(b.link_id, now, b.id))) return fail(410, BOOKING_TEXTS.expired);
      const o = await offerOfType(b.type_id);
      if (!o || (placeOf(b).kind === "call" && !(await callsWork(b.workspace_id)))) return fail(404, BOOKING_TEXTS.gone);
      const still = o.hosts.map((h) => h.id);
      // In turn somebody may have left the type meanwhile, together everyone
      // it has now is needed.
      const wanted = o.together || !o.team ? still : hosts.filter((id) => still.includes(id));
      const free = await mustBeFree(askedFor(o, b, wanted, every), { now, except: b, asked: b.created_at });
      const chosen = await chosenHosts(o, free, now, b.id);
      if (o.team) await setHosts(b.id, chosen);
      await makeFirm(chosen, b, now, true);
    });
    const current = offer.hosts.map((h) => h.id);
    if (!offer.team || offer.together) await firm(current, true);
    else {
      // Who was chosen when the time was held; else somebody else who is free.
      const held = current.filter((id) => id === first.host_id);
      const others = current.filter((id) => id !== first.host_id);
      try {
        if (!held.length) throw new HttpError(409, TAKEN);
        await firm(held, false);
      } catch (error) {
        if (!(error instanceof HttpError) || ![409, 503].includes(error.status) || !others.length) throw error;
        await firm(others, false);
      }
    }
  }
  const view = await publicBooking(token, "", now);
  return view.state === "confirmed" ? { ...view, after: afterOf((await offerOfType(first.type_id))?.config) } : view;
}

// The other times this booking could take.
export async function moveSlots(token: Token, range: Parameters<typeof span.parse>[0], address: string, now = Date.now()) {
  limit("book-slots", address, 120, 10 * MINUTE, now);
  const b = await byToken(token, now);
  const { from, to } = span.parse(range);
  const offer = stateOf(b, now) === "confirmed" ? await offerOfType(b.type_id) : null;
  const none: number[] = [];
  if (!offer) return { starts: none };
  const hosts = await hostsOf(b);
  return { starts: !hosts.length ? [] : (await listedTimes(askedFor(offer, b, hosts), from, to, { now, except: b })).filter((s) => s !== b.starts_at) };
}

const reasonInput = z.string().trim().max(500).default("");
const startInput = z.number().int().positive();
type Reason = Parameters<typeof reasonInput.parse>[0];
export async function moveBooking(token: Token, start: Parameters<typeof startInput.parse>[0], reason: Reason, address: string, now = Date.now()): Promise<PublicBooking> {
  limit("book-change", address, 30, 10 * MINUTE, now);
  const to = startInput.parse(start);
  const why = reasonInput.parse(reason ?? undefined);
  const first = await byToken(token, now);
  const offer = await offerOfType(first.type_id);
  if (stateOf(first, now) !== "confirmed" || !offer) return fail(409, BOOKING_TEXTS.fixed);
  if (first.starts_at <= now) fail(409, BOOKING_TEXTS.over);
  if (!allow(`book-moves:${first.id}`, 6, HOUR, now)) fail(429, BOOKING_TEXTS.many);
  // It stays with whom it is with.
  const people = await hostsOf(first);
  if (!people.length) return fail(409, BOOKING_TEXTS.fixed);
  await inTurn(askedFor(offer, first, people), to, { now, except: first }, async (mustBeFree) => {
    const b = await byToken(token, now);
    const o = await offerOfType(b.type_id);
    const m = b.meeting_id ? await meetingRow(b.meeting_id) : null;
    if (stateOf(b, now) !== "confirmed" || !o || !m) return fail(409, BOOKING_TEXTS.fixed);
    if (b.starts_at === to) return;
    const hosts = await hostsOf(b);
    const host = await identityOf(hosts[0] ?? null);
    // Handed over since: its new host was not asked about.
    if (!host) return fail(409, BOOKING_TEXTS.fixed);
    await mustBeFree(askedFor(o, b, hosts), { now, except: b });
    const zone = localToMs(msToLocal(to, o.config.timeZone), o.config.timeZone) === to ? o.config.timeZone : "UTC";
    try {
      await updateMeeting(host, { meetingId: m.id, start: msToLocal(to, zone), timeZone: zone }, now, { reason: why });
    } catch (e) {
      if (e instanceof RoomError) fail(409, TAKEN);
      throw e;
    }
  });
  return await publicBooking(token, "", now);
}

export async function cancelBooking(token: Token, reason: Reason, address: string, now = Date.now()): Promise<PublicBooking> {
  limit("book-change", address, 30, 10 * MINUTE, now);
  const why = reasonInput.parse(reason ?? undefined);
  const first = await byToken(token, now);
  const view = await publicBooking(token, "", now);
  await transaction(async () => {
    await lockTurn({ team: !!first.team_id, typeId: first.type_id, hostIds: await hostsOf(first) });
    const b = await byToken(token, now);
    const state = stateOf(b, now);
    if (state === "over") return fail(409, BOOKING_TEXTS.over);
    // Never firm: nothing of it stays.
    if (state === "held" || state === "expired") await run("DELETE FROM appt_bookings WHERE id=?", b.id);
    if (state !== "confirmed" || !b.meeting_id) return;
    await cancelMeeting((await identityOf(b.host_id))!, { meetingId: b.meeting_id }, now, { reason: why });
  });
  return { ...view, state: "cancelled", canMove: false };
}
