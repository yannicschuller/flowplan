// Guest links of scheduled meetings (#953): people without an account join
// a meeting's call through a link, after a moderator let them in from the
// waiting room. The workspace switch "guestlinks" (off until the owners
// switch it on) decides whether there are any; moderators (the organiser
// and who may edit the meeting's space) create them, admit guests and send
// them out again.
//
// What a guest gets: audio, video and screen sharing in this meeting's call
// – no chat, no pointer, no name of anyone but the call's participants –
// and, when a moderator chose one, a page that is shared through a share
// link (shown through that link with its own rules: password, end, role).
// Nothing else of the workspace: the guest is no account, no session, no
// cookie; every request carries the signed link and the guest's own key
// (modules/calls/tokens.ts). Requests are limited per address (hashed,
// kept in memory only – ipKey) and per meeting; stored per guest are only
// the name they typed, the waiting room's state and when they were last
// seen – gone with the meeting, and an hour after they were last seen.
//
// A running call has a guest link of its own (#974, ./call-guest-link.ts):
// the same waiting room, keys, limits and call for its guests – the "host"
// of a guest (GuestHost) is then the call's link instead of a meeting, and
// the link ends with the call.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, max, ne, or, sql } from "drizzle-orm";
import { audit, id as newId, one, run } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { callsTable } from "@/modules/platform/db-schema/calls";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { schedGuestsTable } from "@/modules/platform/db-schema/sched-guests";
import { schedMeetingsTable } from "@/modules/platform/db-schema/sched-meetings";
import { shareLinksTable } from "@/modules/platform/db-schema/share-links";
import { usersTable } from "@/modules/platform/db-schema/users";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { moduleOffIn } from "@/modules/feature-modules/workspace-modules";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";
import type { Identity } from "@/modules/shared/types";
import { guestKey, readToken, signToken, validGuestKey } from "./tokens";
import { meetingRow, requireMeeting, type MeetingRow } from "./meeting-read";
// Registers the live nudge of a new notification (flowplanNotificationHook), which the guest notices need.
import "@/modules/workspaces/workspace-live";
import { GUEST_NAME_MAX, meetingHash } from "@/modules/shared/meeting-rules";

// Where a guest came in: a meeting's guest link, or the link of a running
// call (#974) – sched_guests.meeting_id or .link_id.
export type CallGuestLinkRow = { id: string; call_id: string; workspace_id: string; nonce: string; title: string; share: string | null; created_by: string | null; created_at: number };
export type GuestHost = { kind: "meeting"; id: string; meeting?: MeetingRow } | { kind: "call"; id: string; link?: CallGuestLinkRow };
export const hostColumn = (host: Pick<GuestHost, "kind">) => (host.kind === "meeting" ? "meeting_id" : "link_id");
export const meetingHost = (m: MeetingRow): GuestHost => ({ kind: "meeting", id: m.id, meeting: m });
// sched_guests' column of the host (hostColumn) and the host's guests.
const hostOf = (host: Pick<GuestHost, "kind">) => schedGuestsTable[hostColumn(host)];
const guestsOf = (host: Pick<GuestHost, "kind" | "id">) => eq(hostOf(host), host.id);
// Whether a share link is still there.
const shareLinkThere = async (token: string) => (await orm.select({ x: sql`1` }).from(shareLinksTable).where(eq(shareLinksTable.token, token)).limit(1))[0];

const DAY = 86_400_000;
export const GUEST_LIMITS = {
  // Knocks per address and per meeting in GUEST_WINDOW_MS.
  perAddress: 10,
  perMeeting: 40,
  waiting: 20,
  name: GUEST_NAME_MAX,
} as const;
export const GUEST_WINDOW_MS = 10 * 60_000;
// A guest not seen for this long leaves the waiting room (the page asks
// every few seconds while open).
export const GUEST_STALE_MS = 70_000;
export const GUEST_TEXTS = {
  invalid: "Dieser Gastlink ist ungültig oder abgelaufen.",
  off: "Gastlinks sind in diesem Arbeitsbereich ausgeschaltet.",
  many: "Zu viele Anfragen. Bitte versuche es in ein paar Minuten noch einmal.",
  full: "Im Warteraum ist gerade kein Platz. Bitte versuche es gleich noch einmal.",
  name: "Bitte gib deinen Namen ein.",
  gone: "Du bist nicht (mehr) in diesem Meeting.",
  share: "Diese Seite ist nicht über einen Freigabelink dieses Arbeitsbereichs geteilt.",
};
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};

// ---- The link ----

const guestsOn = async (m: Pick<MeetingRow, "workspace_id">) =>
  !(await moduleOffIn("scheduling", m.workspace_id)) && !(await moduleOffIn("calls", m.workspace_id)) && !(await moduleOffIn("guestlinks", m.workspace_id));
// Valid until a day after the meeting's last occurrence (two years from
// its creation for a series without end).
const linkExpires = (m: MeetingRow) => (m.ends_at === null ? Number(m.created_at) + 2 * 365 * DAY : Number(m.ends_at)) + DAY;
export async function guestUrl(m: MeetingRow) {
  if (!m.guest_nonce || !(await guestsOn(m))) return null;
  const token = signToken({ scope: "guest", meeting: m.id, attendee: null, nonce: m.guest_nonce, expires: linkExpires(m) });
  return `${appUrl().replace(/\/$/, "")}/meet/${token}`;
}
export async function enableGuestLink(user: Identity, m: MeetingRow, _now = Date.now()) {
  if (!(await guestsOn(m))) fail(403, GUEST_TEXTS.off);
  if (!m.guest_nonce) await orm.update(schedMeetingsTable).set({ guest_nonce: randomBytes(16).toString("base64url") }).where(eq(schedMeetingsTable.id, m.id));
  await audit(user.id, "scheduling.guestLink", m.id, "on");
}
// scheduling.guestLink: on (a link, kept when there is one), new (every
// earlier link stops working), off (no link; waiting guests go); `share`:
// the share link (its token) of a page guests may see, or null.
export const guestLinkInput = z.object({
  meetingId: z.uuid(),
  mode: z.enum(["on", "new", "off"]),
  share: z.uuid().nullable().optional(),
});
export async function setGuestLink(user: Identity, input: Parameters<typeof guestLinkInput.parse>[0]) {
  const b = guestLinkInput.parse(input);
  const { m } = await requireMeeting(user, b.meetingId, true);
  if (b.mode !== "off" && !(await guestsOn(m))) fail(403, GUEST_TEXTS.off);
  if (b.share) {
    const [link] = await orm
      .select({ workspace_id: pagesTable.workspace_id })
      .from(shareLinksTable)
      .innerJoin(pagesTable, eq(pagesTable.id, shareLinksTable.root_id))
      .where(and(eq(shareLinksTable.token, b.share), isNull(pagesTable.deleted_at)))
      .limit(1);
    if (!link || link.workspace_id !== m.workspace_id) fail(400, GUEST_TEXTS.share);
  }
  if (b.mode === "off") {
    await orm.update(schedMeetingsTable).set({ guest_nonce: null, guest_share: null }).where(eq(schedMeetingsTable.id, m.id));
    await dropGuests(m.id);
  } else {
    const fresh = b.mode === "new" || !m.guest_nonce;
    if (fresh) {
      await orm.update(schedMeetingsTable).set({ guest_nonce: randomBytes(16).toString("base64url") }).where(eq(schedMeetingsTable.id, m.id));
      if (b.mode === "new") await dropGuests(m.id);
    }
    if (b.share !== undefined) await orm.update(schedMeetingsTable).set({ guest_share: b.share }).where(eq(schedMeetingsTable.id, m.id));
  }
  await audit(user.id, "scheduling.guestLink", m.id, b.mode);
  const next = (await meetingRow(m.id))!;
  return { url: await guestUrl(next), share: next.guest_share };
}

// The meeting of a guest link: genuine, not ended, still the meeting's
// current link, and guest links on there. Throws otherwise (404 – nothing
// about the meeting).
type GuestToken = Parameters<typeof readToken>[0];
export async function meetingOfGuestLink(token: GuestToken) {
  const t = readToken(token, "guest");
  const m = t ? await meetingRow(t.meeting) : null;
  if (!t || !m || !m.guest_nonce || m.guest_nonce !== t.nonce || !(await guestsOn(m))) return fail(404, GUEST_TEXTS.invalid);
  return m!;
}
// The host of a guest link: a meeting's, or a running call's (#974) – the
// call still running, the link not revoked, guest links and calls on.
export async function hostOfGuestLink(token: GuestToken): Promise<GuestHost> {
  if (readToken(token, "guest")) return meetingHost(await meetingOfGuestLink(token));
  const t = readToken(token, "call");
  const { callLinkOf } = await import("./call-link");
  const link = t ? await callLinkOf(t.meeting) : null;
  if (!t || !link || link.nonce !== t.nonce) return fail(404, GUEST_TEXTS.invalid);
  return { kind: "call", id: link!.id, link: link! };
}
// The call a host's guests join: the meeting's call once it runs, or the
// link's call while it runs (null: none).
export async function hostCall(host: GuestHost) {
  const { runningCall } = await import("./store");
  if (host.kind === "meeting") return await runningCall({ kind: "meeting", id: host.id });
  const callId = host.link?.call_id;
  const call = callId
    ? (await orm.select({ context_kind: sql<"page">`${callsTable.context_kind}`, context_id: callsTable.context_id }).from(callsTable).where(eq(callsTable.id, callId)).limit(1))[0]
    : undefined;
  const running = call ? await runningCall({ kind: call.context_kind, id: call.context_id }) : null;
  return running && running.id === callId ? running : null;
}
// Something about the host's guests changed: a meeting's moderators see it
// at once; a call's moderators ask every few seconds (the call screen).
async function hostChanged(host: GuestHost) {
  if (host.kind !== "meeting") return;
  const { meetingsChanged } = await import("./live");
  meetingsChanged({ id: host.id });
}

// Who a guest page names as the host: the organiser's (or the link's
// maker's) display name – nothing else of them.
async function hostName(userId: string | null) {
  if (!userId) return null;
  return (await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.name || null;
}

// What the guest page shows before knocking: the meeting's title and time,
// who organises it, whether its call runs, and the shared page's link –
// nothing else.
export async function guestLanding(token: GuestToken, now = Date.now()) {
  const host = await hostOfGuestLink(token);
  // A call's link (#974): its title (empty for a direct conversation) and
  // the page shared through a share link, if a moderator chose one.
  if (host.kind === "call") {
    const link = host.link!;
    return {
      kind: "call" as const,
      title: link.title,
      start: null,
      duration: 0,
      timeZone: "",
      running: true,
      organizer: await hostName(link.created_by),
      call: !!(await hostCall(host)),
      share: link.share && (await shareLinkThere(link.share)) ? link.share : null,
    };
  }
  const m = host.meeting!;
  const { runningCall } = await import("./store");
  const { nextOccurrence, runningAt } = await import("@/modules/shared/time");
  const { timeOf } = await import("./meeting-read");
  const next = m.status === "scheduled" ? nextOccurrence(timeOf(m), now) : null;
  return {
    kind: "meeting" as const,
    title: m.title,
    start: next,
    duration: m.duration_min,
    timeZone: m.time_zone,
    running: runningAt(timeOf(m), next, now),
    organizer: await hostName(m.organizer_id),
    call: !!(await runningCall({ kind: "meeting", id: m.id })),
    share: m.guest_share && (await shareLinkThere(m.guest_share)) ? m.guest_share : null,
  };
}

// ---- The waiting room ----

export type GuestRow = { id: string; meeting_id: string | null; link_id?: string | null; name: string; state: "waiting" | "admitted" | "refused" | "incall"; client_id: string | null; call_id: string | null; media: string | null; created_at: number; seen_at: number };
const guestName = z
  .string()
  .transform((s) => s.replace(/[^\x20-\x7e\u0080-\uffff]|[<>]/g, "").replace(/\s+/g, " ").trim())
  .pipe(z.string().min(1, GUEST_TEXTS.name).max(GUEST_LIMITS.name));

// A guest knocks: a place in the waiting room, the key for what follows.
// `address`: ipKey() of the request ("" when unknown – then only the
// meeting's limit counts).
export async function knock(token: GuestToken, name: Parameters<typeof guestName.parse>[0], address: string, now = Date.now()) {
  const host = await hostOfGuestLink(token);
  const shown = guestName.parse(name);
  if (address && !allow(`meet-knock:${address}`, GUEST_LIMITS.perAddress, GUEST_WINDOW_MS, now)) fail(429, GUEST_TEXTS.many);
  if (!allow(`meet-knock-meeting:${host.id}`, GUEST_LIMITS.perMeeting, GUEST_WINDOW_MS, now)) fail(429, GUEST_TEXTS.many);
  await dropStale(host, now);
  const [waiting] = await orm
    .select({ n: sql<number>`count(*)` })
    .from(schedGuestsTable)
    .where(and(guestsOf(host), eq(schedGuestsTable.state, "waiting")));
  if (Number(waiting?.n) >= GUEST_LIMITS.waiting) fail(429, GUEST_TEXTS.full);
  const id = newId();
  // The line follows the knocks: two in the same millisecond would tie and
  // fall back to the random id, so the later one comes one ms after.
  const [last] = await orm.select({ m: max(schedGuestsTable.created_at) }).from(schedGuestsTable).where(guestsOf(host));
  const at = Math.max(now, Number(last?.m ?? 0) + 1);
  await orm.insert(schedGuestsTable).values({ id, [hostColumn(host)]: host.id, name: shown, state: "waiting", created_at: at, seen_at: now });
  // A call's moderators see the waiting room in the call itself (#974).
  if (host.kind === "call") return { guest: id, key: guestKey(id), name: shown };
  const m = host.meeting!;
  // The organiser hears of it (at most once a minute per meeting).
  // Raw: the notification fields are column and placeholder lists (notification-fields.ts).
  if (m.organizer_id && allow(`meet-knock-notice:${m.id}`, 1, 60_000, now))
    await run(
      `INSERT INTO notifications(id,user_id,body,page_id,kind,link,${NOTIFICATION_FIELDS}) VALUES(?,?,?,NULL,'meeting',?,${NOTIFICATION_FIELD_VALUES})`,
      newId(),
      m.organizer_id,
      `Gast wartet: ${shown}`,
      meetingHash(m.id),
      ...notificationFields({ subtype: "meeting_guest", params: { guest: shown, meeting: m.title } }),
    );
  const { meetingsChanged } = await import("./live");
  meetingsChanged(m);
  return { guest: id, key: guestKey(id), name: shown };
}

// The guest of a request: link and key checked, the row still there.
const guestIdSchema = z.uuid();
export async function requireGuest(token: GuestToken, guestId: Parameters<typeof guestIdSchema.safeParse>[0], key: Parameters<typeof validGuestKey>[1]) {
  const host = await hostOfGuestLink(token);
  const id = guestIdSchema.safeParse(guestId);
  if (!id.success || !validGuestKey(id.data, key)) return fail(403, GUEST_TEXTS.gone);
  // Raw: the whole row (SELECT *) goes to the route handlers (app/api/meet).
  const guest = await one<GuestRow>(`SELECT * FROM sched_guests WHERE id=? AND ${hostColumn(host)}=?`, id.data, host.id);
  if (!guest || guest.state === "refused") return fail(403, GUEST_TEXTS.gone);
  return { host, guest: guest! };
}
// The waiting room asks: the guest's state (seen now) and, while waiting,
// their place in the line (1: next) – a count, no names.
export async function guestState(token: GuestToken, guestId: Parameters<typeof guestIdSchema.safeParse>[0], key: Parameters<typeof validGuestKey>[1], now = Date.now()) {
  const { host, guest } = await requireGuest(token, guestId, key);
  if (now - Number(guest.seen_at) > 15_000) await orm.update(schedGuestsTable).set({ seen_at: now }).where(eq(schedGuestsTable.id, guest.id));
  const g = schedGuestsTable;
  const ahead =
    guest.state === "waiting"
      ? (
          await orm
            .select({ n: sql<number>`count(*)` })
            .from(g)
            .where(
              and(
                guestsOf(host),
                eq(g.state, "waiting"),
                gte(g.seen_at, now - GUEST_STALE_MS),
                or(lt(g.created_at, guest.created_at), and(eq(g.created_at, guest.created_at), lt(g.id, guest.id))),
              ),
            )
        )[0]
      : null;
  return { state: guest.state, call: !!(await hostCall(host)), ...(!!ahead && { position: Number(ahead.n) + 1 }) };
}
export async function guestLeaves(token: GuestToken, guestId: Parameters<typeof guestIdSchema.safeParse>[0], key: Parameters<typeof validGuestKey>[1]) {
  const { host, guest } = await requireGuest(token, guestId, key);
  await orm.delete(schedGuestsTable).where(eq(schedGuestsTable.id, guest.id));
  if (guest.call_id) {
    const { announceCall } = await import("./store");
    await announceCall(guest.call_id);
  }
  await hostChanged(host);
  return { ok: true };
}

// For moderators: who waits, was let in or is in the call.
export async function waitingGuests(meetingId: string, now = Date.now()) {
  return await hostGuests({ kind: "meeting", id: meetingId }, now);
}
export async function hostGuests(host: GuestHost, now = Date.now()) {
  return (
    await orm
      .select({ id: schedGuestsTable.id, name: schedGuestsTable.name, created_at: schedGuestsTable.created_at, state: sql<GuestRow["state"]>`${schedGuestsTable.state}` })
      .from(schedGuestsTable)
      .where(and(guestsOf(host), inArray(schedGuestsTable.state, ["waiting", "admitted", "incall"]), gte(schedGuestsTable.seen_at, now - GUEST_STALE_MS)))
      // Match guestState when several guests knock in the same millisecond.
      .orderBy(asc(schedGuestsTable.created_at), asc(schedGuestsTable.id))
  ).map((g) => ({
    id: g.id,
    name: g.name,
    since: Number(g.created_at),
    state: g.state,
  }));
}
// scheduling.guest: a moderator lets a guest in, or sends them away (out
// of the call as well).
export const admitInput = z.object({ meetingId: z.uuid(), guestId: z.uuid(), allow: z.boolean() });
export async function admitGuest(user: Identity, input: Parameters<typeof admitInput.parse>[0]) {
  const b = admitInput.parse(input);
  const { m } = await requireMeeting(user, b.meetingId, true);
  if (b.allow && !(await guestsOn(m))) fail(403, GUEST_TEXTS.off);
  const name = await decideGuest(meetingHost(m), b.guestId, b.allow);
  await audit(user.id, b.allow ? "scheduling.guestAdmit" : "scheduling.guestRefuse", m.id, name.slice(0, 60));
  return { guests: await waitingGuests(m.id) };
}
// A moderator lets a guest of the host in, or sends them away – out of the
// call as well. Answers the guest's name (for the audit log).
export async function decideGuest(host: GuestHost, guestId: string, allowed: boolean) {
  const [guest] = await orm
    .select({ id: schedGuestsTable.id, name: schedGuestsTable.name, state: schedGuestsTable.state, call_id: schedGuestsTable.call_id })
    .from(schedGuestsTable)
    .where(and(eq(schedGuestsTable.id, guestId), guestsOf(host)))
    .limit(1);
  if (!guest) return fail(404, GUEST_TEXTS.gone);
  if (allowed) {
    if (guest!.state === "waiting") await orm.update(schedGuestsTable).set({ state: "admitted" }).where(eq(schedGuestsTable.id, guest!.id));
  } else {
    await orm.update(schedGuestsTable).set({ state: "refused", call_id: null, media: null }).where(eq(schedGuestsTable.id, guest!.id));
    if (guest!.call_id) {
      const { deliver } = await import("./hub");
      const { announceCall } = await import("./store");
      deliver({ callId: guest!.call_id, to: guest!.id, payload: { type: "revoked" } });
      await announceCall(guest!.call_id);
    }
  }
  await hostChanged(host);
  return guest!.name;
}

// Every guest of a meeting goes (link off or new, meeting cancelled).
export async function dropGuests(meetingId: string) {
  await dropHostGuests({ kind: "meeting", id: meetingId });
}
// Every guest of a host goes; those in the call hear "revoked".
export async function dropHostGuests(host: GuestHost) {
  const inCall = await orm
    .select({ id: schedGuestsTable.id, call_id: schedGuestsTable.call_id })
    .from(schedGuestsTable)
    .where(and(guestsOf(host), isNotNull(schedGuestsTable.call_id)));
  await orm.delete(schedGuestsTable).where(guestsOf(host));
  if (!inCall.length) return;
  const { deliver } = await import("./hub");
  const { announceCall } = await import("./store");
  for (const g of inCall) {
    deliver({ callId: g.call_id!, to: g.id, payload: { type: "revoked" } });
    await announceCall(g.call_id!);
  }
}
// Guests not seen for a while, and refused ones after an hour.
export async function dropStale(host: GuestHost | null, now = Date.now()) {
  if (host) await orm.delete(schedGuestsTable).where(and(guestsOf(host), ne(schedGuestsTable.state, "incall"), lt(schedGuestsTable.seen_at, now - 10 * 60_000)));
  else await orm.delete(schedGuestsTable).where(lt(schedGuestsTable.seen_at, now - 60 * 60_000));
}
