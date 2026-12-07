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
// (lib/scheduling/tokens.ts). Requests are limited per address (hashed,
// kept in memory only – ipKey) and per meeting; stored per guest are only
// the name they typed, the waiting room's state and when they were last
// seen – gone with the meeting, and an hour after they were last seen.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { all, audit, id as newId, one, run } from "../db";
import { HttpError, appUrl } from "../auth";
import { allow } from "../action-limits";
import { moduleOffIn } from "../workspace-modules";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "../notification-fields";
import type { Identity } from "../types";
import { guestKey, readToken, signToken, validGuestKey } from "./tokens";
import { meetingHash, meetingRow, requireMeeting, type MeetingRow } from "./meetings";

const DAY = 86_400_000;
export const GUEST_LIMITS = {
  // Knocks per address and per meeting in GUEST_WINDOW_MS.
  perAddress: 10,
  perMeeting: 40,
  waiting: 20,
  name: 60,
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
  if (!m.guest_nonce) await run("UPDATE sched_meetings SET guest_nonce=? WHERE id=?", randomBytes(16).toString("base64url"), m.id);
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
export async function setGuestLink(user: Identity, input: unknown) {
  const b = guestLinkInput.parse(input);
  const { m } = await requireMeeting(user, b.meetingId, true);
  if (b.mode !== "off" && !(await guestsOn(m))) fail(403, GUEST_TEXTS.off);
  if (b.share) {
    const link = await one<{ workspace_id: string }>("SELECT p.workspace_id FROM share_links l JOIN pages p ON p.id=l.root_id WHERE l.token=? AND p.deleted_at IS NULL", b.share);
    if (!link || link.workspace_id !== m.workspace_id) fail(400, GUEST_TEXTS.share);
  }
  if (b.mode === "off") {
    await run("UPDATE sched_meetings SET guest_nonce=NULL,guest_share=NULL WHERE id=?", m.id);
    await dropGuests(m.id);
  } else {
    const fresh = b.mode === "new" || !m.guest_nonce;
    if (fresh) {
      await run("UPDATE sched_meetings SET guest_nonce=? WHERE id=?", randomBytes(16).toString("base64url"), m.id);
      if (b.mode === "new") await dropGuests(m.id);
    }
    if (b.share !== undefined) await run("UPDATE sched_meetings SET guest_share=? WHERE id=?", b.share, m.id);
  }
  await audit(user.id, "scheduling.guestLink", m.id, b.mode);
  const next = (await meetingRow(m.id))!;
  return { url: await guestUrl(next), share: next.guest_share };
}

// The meeting of a guest link: genuine, not ended, still the meeting's
// current link, and guest links on there. Throws otherwise (404 – nothing
// about the meeting).
export async function meetingOfGuestLink(token: unknown) {
  const t = readToken(token, "guest");
  const m = t ? await meetingRow(t.meeting) : null;
  if (!t || !m || !m.guest_nonce || m.guest_nonce !== t.nonce || !(await guestsOn(m))) return fail(404, GUEST_TEXTS.invalid);
  return m!;
}

// What the guest page shows before knocking: the meeting's title and time,
// whether its call runs, and the shared page's link – nothing else.
export async function guestLanding(token: unknown, now = Date.now()) {
  const m = await meetingOfGuestLink(token);
  const { runningCall } = await import("../calls/store");
  const { nextOccurrence, runningAt } = await import("./time");
  const { timeOf } = await import("./meetings");
  const next = m.status === "scheduled" ? nextOccurrence(timeOf(m), now) : null;
  return {
    title: m.title,
    start: next,
    duration: m.duration_min,
    timeZone: m.time_zone,
    running: runningAt(timeOf(m), next, now),
    call: !!(await runningCall({ kind: "meeting", id: m.id })),
    share: m.guest_share && (await one("SELECT 1 FROM share_links WHERE token=?", m.guest_share)) ? m.guest_share : null,
  };
}

// ---- The waiting room ----

export type GuestRow = { id: string; meeting_id: string; name: string; state: "waiting" | "admitted" | "refused" | "incall"; client_id: string | null; call_id: string | null; media: string | null; created_at: number; seen_at: number };
const cleanName = (value: unknown) =>
  z
    .string()
    .transform((s) => s.replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1, GUEST_TEXTS.name).max(GUEST_LIMITS.name))
    .parse(value);

// A guest knocks: a place in the waiting room, the key for what follows.
// `address`: ipKey() of the request ("" when unknown – then only the
// meeting's limit counts).
export async function knock(token: unknown, name: unknown, address: string, now = Date.now()) {
  const m = await meetingOfGuestLink(token);
  const shown = cleanName(name);
  if (address && !allow(`meet-knock:${address}`, GUEST_LIMITS.perAddress, GUEST_WINDOW_MS, now)) fail(429, GUEST_TEXTS.many);
  if (!allow(`meet-knock-meeting:${m.id}`, GUEST_LIMITS.perMeeting, GUEST_WINDOW_MS, now)) fail(429, GUEST_TEXTS.many);
  await dropStale(m.id, now);
  const waiting = await one<{ n: number }>("SELECT COUNT(*) n FROM sched_guests WHERE meeting_id=? AND state='waiting'", m.id);
  if (Number(waiting?.n) >= GUEST_LIMITS.waiting) fail(429, GUEST_TEXTS.full);
  const id = newId();
  await run("INSERT INTO sched_guests(id,meeting_id,name,state,created_at,seen_at) VALUES(?,?,?,'waiting',?,?)", id, m.id, shown, now, now);
  // The organiser hears of it (at most once a minute per meeting).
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
export async function requireGuest(token: unknown, guestId: unknown, key: unknown) {
  const m = await meetingOfGuestLink(token);
  const id = z.uuid().safeParse(guestId);
  if (!id.success || !validGuestKey(id.data, key)) return fail(403, GUEST_TEXTS.gone);
  const guest = await one<GuestRow>("SELECT * FROM sched_guests WHERE id=? AND meeting_id=?", id.data, m.id);
  if (!guest || guest.state === "refused") return fail(403, GUEST_TEXTS.gone);
  return { m, guest: guest! };
}
// The waiting room asks: the guest's state (seen now).
export async function guestState(token: unknown, guestId: unknown, key: unknown, now = Date.now()) {
  const { m, guest } = await requireGuest(token, guestId, key);
  if (now - Number(guest.seen_at) > 15_000) await run("UPDATE sched_guests SET seen_at=? WHERE id=?", now, guest.id);
  const { runningCall } = await import("../calls/store");
  return { state: guest.state, call: !!(await runningCall({ kind: "meeting", id: m.id })) };
}
export async function guestLeaves(token: unknown, guestId: unknown, key: unknown) {
  const { m, guest } = await requireGuest(token, guestId, key);
  await run("DELETE FROM sched_guests WHERE id=?", guest.id);
  if (guest.call_id) {
    const { announceCall } = await import("../calls/store");
    await announceCall(guest.call_id);
  }
  const { meetingsChanged } = await import("./live");
  meetingsChanged(m);
  return { ok: true };
}

// For moderators: who waits, was let in or is in the call.
export async function waitingGuests(meetingId: string, now = Date.now()) {
  return (await all<GuestRow>("SELECT * FROM sched_guests WHERE meeting_id=? AND state IN ('waiting','admitted','incall') AND seen_at>=? ORDER BY created_at", meetingId, now - GUEST_STALE_MS)).map((g) => ({
    id: g.id,
    name: g.name,
    since: Number(g.created_at),
    state: g.state,
  }));
}
// scheduling.guest: a moderator lets a guest in, or sends them away (out
// of the call as well).
export const admitInput = z.object({ meetingId: z.uuid(), guestId: z.uuid(), allow: z.boolean() });
export async function admitGuest(user: Identity, input: unknown) {
  const b = admitInput.parse(input);
  const { m } = await requireMeeting(user, b.meetingId, true);
  const guest = await one<GuestRow>("SELECT * FROM sched_guests WHERE id=? AND meeting_id=?", b.guestId, m.id);
  if (!guest) return fail(404, GUEST_TEXTS.gone);
  if (b.allow) {
    if (!(await guestsOn(m))) fail(403, GUEST_TEXTS.off);
    if (guest.state === "waiting") await run("UPDATE sched_guests SET state='admitted' WHERE id=?", guest.id);
  } else {
    await run("UPDATE sched_guests SET state='refused',call_id=NULL,media=NULL WHERE id=?", guest.id);
    if (guest.call_id) {
      const { deliver } = await import("../calls/hub");
      const { announceCall } = await import("../calls/store");
      deliver({ callId: guest.call_id, to: guest.id, payload: { type: "revoked" } });
      await announceCall(guest.call_id);
    }
  }
  await audit(user.id, b.allow ? "scheduling.guestAdmit" : "scheduling.guestRefuse", m.id, guest.name.slice(0, 60));
  const { meetingsChanged } = await import("./live");
  meetingsChanged(m);
  return { guests: await waitingGuests(m.id) };
}

// Every guest of a meeting goes (link off or new, meeting cancelled).
export async function dropGuests(meetingId: string) {
  const inCall = await all<GuestRow>("SELECT * FROM sched_guests WHERE meeting_id=? AND call_id IS NOT NULL", meetingId);
  await run("DELETE FROM sched_guests WHERE meeting_id=?", meetingId);
  if (!inCall.length) return;
  const { deliver } = await import("../calls/hub");
  const { announceCall } = await import("../calls/store");
  for (const g of inCall) {
    deliver({ callId: g.call_id!, to: g.id, payload: { type: "revoked" } });
    await announceCall(g.call_id!);
  }
}
// Guests not seen for a while, and refused ones after an hour.
export async function dropStale(meetingId: string | null, now = Date.now()) {
  if (meetingId) await run("DELETE FROM sched_guests WHERE meeting_id=? AND state<>'incall' AND seen_at<?", meetingId, now - 10 * 60_000);
  else await run("DELETE FROM sched_guests WHERE seen_at<?", now - 60 * 60_000);
}
