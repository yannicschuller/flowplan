// Booking an appointment without an account (#1655): the page's data, its
// free times, choosing one, making it firm, moving and cancelling it.
// app/api/book/[...path]/handler.ts and the pages under /book call these.
//
//   chosen  → held for 15 minutes, a mail with a link goes out
//   the link's page, a click on "Confirm" → firm: a scheduled meeting of
//           the member (lib/scheduling/meetings.ts) with the visitor as the
//           invited address (a type may skip the click)
//
// Reading never changes anything: mail filters open links. What a visitor
// learns is what the page shows and which times are free – never why one is
// not, nor anything about other bookings. Limits per address (hashed, in
// memory only), per type and per e-mail address; no cookie. No request to
// another server runs inside a transaction (./free.ts).
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { allow, mailAllowed } from "../action-limits";
import { HttpError } from "../auth";
import { contentLocale } from "../content-locale";
import { id as newId, lockFor, one, run, transaction } from "../db";
import { validZone } from "../date-values";
import { CHALLENGE_TTL_MS, MIN_ANSWER_MS, POW_FAILED, TOO_FAST, issueChallenge, proofSchema, readChallenge, solves } from "../form-protection";
import { cancelMeeting, createMeeting, meetingRow, updateMeeting } from "../scheduling/meetings";
import { localToMs, msToLocal } from "../scheduling/time";
import { readToken } from "../scheduling/tokens";
import { RoomError } from "../rooms/store";
import type { Identity } from "../types";
import { overview } from "./calendars";
import { HOLD_MS, asksPhone, readAnswers, type PlaceKind, type Question, type TypeConfig } from "./config";
import { bookingMade } from "./events";
import { onwardUrl } from "./links";
import { linkFree, offerOfLink } from "./one-time";
import type { AfterBooking } from "./shared";
import { TAKEN, inTurn, openTimes, type Asked } from "./free";
import { hostName, mailHold } from "./mails";
import { meetingTitle } from "./rounds";
import { TYPE_LISTED, bookingById, callsWork, offerAt, offerOfType, placeOf, publicPageOf, type Booking, type Offer } from "./store";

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
const asked = (o: Offer): Asked => ({ hostId: o.host.id, workspaceId: o.page.workspace_id, typeId: o.type.id, config: o.config });

// ---- The pages ----

export type PublicType = { slug: string; name: string; description: string; color: string; duration: number; place: PlaceKind };
export type PublicBookingPage = { slug: string; name: string; intro: string; types: PublicType[] };
export type PublicOffer = { page: { slug: string; name: string }; type: PublicType; questions: Question[]; asksPhone: boolean; confirm: boolean; timeZone: string; lastDay: number };
const typeView = (type: Offer["type"], c: TypeConfig): PublicType => ({ slug: type.slug, name: type.name, description: c.description, color: c.color, duration: c.duration, place: c.place.kind });

export async function bookingPage(slug: string): Promise<PublicBookingPage | null> {
  const open = await publicPageOf(slug);
  return open && { slug, name: open.page.title || open.host.name, intro: open.page.intro, types: open.types.map((t) => typeView(t.type, t.config)) };
}
export async function bookingOffer(pageSlug: string, typeSlug: string, now = Date.now()): Promise<PublicOffer | null> {
  return offerView(await offerAt(pageSlug, typeSlug), now);
}
export const linkOffer = async (token: string, now = Date.now()): Promise<PublicOffer | null> => offerView(await offerOfLink(token, now), now);
function offerView(o: Offer | null, now: number): PublicOffer | null {
  if (!o) return null;
  const c = o.config;
  return { page: { slug: o.page.slug, name: o.page.title || o.host.name }, type: typeView(o.type, c), questions: c.questions, asksPhone: asksPhone(c), confirm: c.confirm, timeZone: c.timeZone, lastDay: now + (c.horizon + 1) * DAY };
}

const span = z.object({ from: z.coerce.number().int().nonnegative(), to: z.coerce.number().int() }).refine((s) => s.to > s.from && s.to - s.from <= 45 * DAY, "Ungültiger Zeitraum.");
export async function bookingSlots(where: Where, range: unknown, address: string, now = Date.now()) {
  limit("book-slots", address, 120, 10 * MINUTE, now);
  const o = await offerFor(where, now);
  const { from, to } = span.parse(range);
  return { starts: await openTimes(asked(o), from, to, { now, outside: await overview(o.host.id, from, to) }) };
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
  website: z.unknown().optional(),
});
export type Requested = { state: "held" | "confirmed"; after?: AfterBooking };
// What a visitor gets to see once it is firm: from the type's settings only.
const afterOf = (c: TypeConfig | undefined): AfterBooking => {
  const url = c?.after.kind === "redirect" ? onwardUrl(c.after.url) : null;
  return url ? { url } : c?.after.kind === "text" && c.after.text ? { text: c.after.text } : null;
};
export async function requestBooking(input: unknown, address: string, now = Date.now()): Promise<Requested> {
  const b = requestInput.parse(input);
  limit("book-request", address, 12, HOUR, now);
  const offer = await offerFor(b, now);
  // A field people never see: answered as if it had worked.
  if (typeof b.website === "string" ? b.website.trim() : b.website) return { state: offer.config.confirm ? "held" : "confirmed" };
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
    if (!o || o.host.id !== offer.host.id || (!offer.linkId && o.type.enabled !== TYPE_LISTED)) return fail(404, BOOKING_TEXTS.gone);
    if (!(await run("INSERT INTO form_challenges(id,expires) VALUES(?,?) ON CONFLICT(id) DO NOTHING", challenge.i, challenge.t + CHALLENGE_TTL_MS)).changes) fail(400, POW_FAILED);
    // Asked again: someone else may have used the link meanwhile.
    if (offer.linkId && !(await linkFree(offer.linkId, now))) fail(404, BOOKING_TEXTS.used);
    // Nobody keeps many times to themselves by not clicking.
    const holds = await one<{ n: number }>("SELECT COUNT(*) n FROM appt_bookings b JOIN appt_visitors v ON v.booking_id=b.id WHERE b.type_id=? AND v.email=? AND b.state='held' AND b.hold_until>?", o.type.id, b.email, now);
    if (Number(holds?.n) >= 3) fail(429, BOOKING_TEXTS.many);
    await mustBeFree(asked(o), { now });
    const c = o.config;
    await run(
      `INSERT INTO appt_bookings(id,workspace_id,host_id,type_id,type_name,state,starts_at,ends_at,buffer_before,buffer_after,room_id,place,reminders,nonce,hold_until,since,created_at,link_id,thanks_minutes)
       VALUES(?,?,?,?,?,'held',?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      o.page.workspace_id,
      o.host.id,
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
    );
    await run("INSERT INTO appt_visitors(booking_id,name,email,time_zone,locale,answers) VALUES(?,?,?,?,?,?)", id, b.name, b.email, b.timeZone, contentLocale(), JSON.stringify(read.answers));
    const booking = (await bookingById(id))!;
    if (c.confirm) await mailHold(booking);
    else await makeFirm(o.host, booking, now);
    return c.confirm ? { state: "held" as const } : { state: "confirmed" as const, after: afterOf(c) };
  });
}

// The scheduled meeting of a booking; inside inTurn, once the time is free.
async function makeFirm(host: Identity, b: Booking, now: number) {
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
        emails: [{ email: b.visitor.email, name: b.visitor.name }],
        ...(b.room_id ? { room: { id: b.room_id } } : {}),
      },
      now,
      { attach: async (m) => await bookingMade(b.id, m.id, now), call: place.kind === "call" },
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
async function byToken(token: unknown, now: number) {
  const t = readToken(token, "booking", now);
  const b = t && (await bookingById(t.meeting));
  if (!t || !b || b.nonce !== t.nonce) return fail(404, BOOKING_TEXTS.link);
  return b;
}
const stateOf = (b: Booking, now: number): BookingState =>
  b.state === "cancelled" ? "cancelled" : b.state === "held" ? (Number(b.hold_until) > now ? "held" : "expired") : !b.meeting_id ? "cancelled" : b.ends_at <= now ? "over" : "confirmed";
export async function publicBooking(token: unknown, address: string, now = Date.now()): Promise<PublicBooking> {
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
// it was booked with.
function askedFor(o: Offer, b: Booking): Asked {
  return {
    hostId: b.host_id,
    workspaceId: b.workspace_id,
    typeId: b.type_id,
    config: { ...o.config, duration: Math.round((b.ends_at - b.starts_at) / MINUTE), bufferBefore: b.buffer_before, bufferAfter: b.buffer_after, roomId: b.room_id },
  };
}

export async function confirmBooking(token: unknown, address: string, now = Date.now()): Promise<PublicBooking> {
  limit("book-change", address, 30, 10 * MINUTE, now);
  const first = await byToken(token, now);
  if (first.state === "held") {
    if (stateOf(first, now) === "expired") fail(410, BOOKING_TEXTS.expired);
    const offer = await offerOfType(first.type_id);
    if (!offer) return fail(404, BOOKING_TEXTS.gone);
    await inTurn(askedFor(offer, first), first.starts_at, { now, except: first, asked: first.created_at }, async (mustBeFree) => {
      const b = await byToken(token, now);
      // Clicked twice: the first click made it firm.
      if (b.state !== "held") return;
      // Its time is up and someone else used the one-time link.
      if (b.link_id && !(await linkFree(b.link_id, now, b.id))) return fail(410, BOOKING_TEXTS.expired);
      const o = await offerOfType(b.type_id);
      if (!o || (placeOf(b).kind === "call" && !(await callsWork(b.workspace_id)))) return fail(404, BOOKING_TEXTS.gone);
      await mustBeFree(askedFor(o, b), { now, except: b, asked: b.created_at });
      await makeFirm(o.host, b, now);
    });
  }
  const view = await publicBooking(token, "", now);
  return view.state === "confirmed" ? { ...view, after: afterOf((await offerOfType(first.type_id))?.config) } : view;
}

// The other times this booking could take.
export async function moveSlots(token: unknown, range: unknown, address: string, now = Date.now()) {
  limit("book-slots", address, 120, 10 * MINUTE, now);
  const b = await byToken(token, now);
  const { from, to } = span.parse(range);
  const offer = stateOf(b, now) === "confirmed" ? await offerOfType(b.type_id) : null;
  if (!offer) return { starts: [] as number[] };
  const outside = await overview(b.host_id, from, to, b);
  return { starts: (await openTimes(askedFor(offer, b), from, to, { now, except: b, outside })).filter((s) => s !== b.starts_at) };
}

const reasonInput = z.string().trim().max(500).default("");
export async function moveBooking(token: unknown, start: unknown, reason: unknown, address: string, now = Date.now()): Promise<PublicBooking> {
  limit("book-change", address, 30, 10 * MINUTE, now);
  const to = z.number().int().positive().parse(start);
  const why = reasonInput.parse(reason ?? undefined);
  const first = await byToken(token, now);
  const offer = await offerOfType(first.type_id);
  if (stateOf(first, now) !== "confirmed" || !offer) return fail(409, BOOKING_TEXTS.fixed);
  if (first.starts_at <= now) fail(409, BOOKING_TEXTS.over);
  if (!allow(`book-moves:${first.id}`, 6, HOUR, now)) fail(429, BOOKING_TEXTS.many);
  await inTurn(askedFor(offer, first), to, { now, except: first }, async (mustBeFree) => {
    const b = await byToken(token, now);
    const o = await offerOfType(b.type_id);
    const m = b.meeting_id ? await meetingRow(b.meeting_id) : null;
    if (stateOf(b, now) !== "confirmed" || !o || !m) return fail(409, BOOKING_TEXTS.fixed);
    if (b.starts_at === to) return;
    await mustBeFree(askedFor(o, b), { now, except: b });
    const zone = localToMs(msToLocal(to, o.config.timeZone), o.config.timeZone) === to ? o.config.timeZone : "UTC";
    try {
      await updateMeeting(o.host, { meetingId: m.id, start: msToLocal(to, zone), timeZone: zone }, now, { reason: why });
    } catch (e) {
      if (e instanceof RoomError) fail(409, TAKEN);
      throw e;
    }
  });
  return await publicBooking(token, "", now);
}

export async function cancelBooking(token: unknown, reason: unknown, address: string, now = Date.now()): Promise<PublicBooking> {
  limit("book-change", address, 30, 10 * MINUTE, now);
  const why = reasonInput.parse(reason ?? undefined);
  const first = await byToken(token, now);
  const view = await publicBooking(token, "", now);
  await transaction(async () => {
    await lockFor(`appointments:${first.host_id}`);
    const b = await byToken(token, now);
    const state = stateOf(b, now);
    if (state === "over") return fail(409, BOOKING_TEXTS.over);
    // Never firm: nothing of it stays.
    if (state === "held" || state === "expired") await run("DELETE FROM appt_bookings WHERE id=?", b.id);
    if (state !== "confirmed" || !b.meeting_id) return;
    const host = await one<{ id: string; name: string; email: string }>("SELECT id,name,email FROM users WHERE id=?", b.host_id);
    await cancelMeeting({ ...host!, groups: [], isAdmin: false } as unknown as Identity, { meetingId: b.meeting_id }, now, { reason: why });
  });
  return { ...view, state: "cancelled", canMove: false };
}
