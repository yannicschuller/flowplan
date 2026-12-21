// Presence and status in the chat (#951): online, away, in a call, a
// custom status with emoji and do not disturb with quiet hours.
//
// Presence is derived from what exists, never stored:
//   - a tab follows the workspace's live channel (/api/live,
//     modules/app-shell/watch-workspace.ts watchWorkspace): the person is there;
//   - a workspace tab says while someone works in it – any input, whatever
//     it shows (#1103, modules/chat/ui/activity-report.ts: POST
//     /api/chat/presence, or GET with active=1 from the chat's views, at
//     most every minute), and every message one sends or reads: they are
//     active.
//   online   a live tab and active within ACTIVE_MS;
//   away     a live tab but idle, or active within RECENT_MS ("recently");
//   offline  otherwise.
//   In a call: in a call of this workspace right now (call_members, #952).
//   In a meeting: a running meeting of the calendar (#953,
//   modules/chat/presence.ts presenceStates). With it, from calendars:
//   "in a meeting until" and "away until" (out of office) –
//   modules/scheduling/calendar-status.ts.
// Kept in memory per instance; several instances or processes tell each
// other over the bus (at most every SHARE_EVERY_MS per person).
//
// Who sees it: full members of a workspace (no guests, no share links)
// see the state of the full members of that workspace – of nobody else,
// and nothing but the state: no places (not which call, page or meeting);
// the only time is when an automatic state from calendars ends.
//
// Status (table user_status, schema 172): an emoji and a short text, with
// an optional end; do not disturb until a time; daily quiet hours in the
// person's time zone. Do not disturb (or quiet hours) silences push
// notifications (modules/notifications/push.ts) and the ringing of calls (modules/calls/store.ts:
// the ring is marked quiet – no sound, no push); the inbox still collects.
import { z } from "zod";
import { and, asc, eq, notExists, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { callMembersTable } from "@/modules/platform/db-schema/call-members";
import { callsTable } from "@/modules/platform/db-schema/calls";
import { membersTable } from "@/modules/platform/db-schema/members";
import { userStatusTable } from "@/modules/platform/db-schema/user-status";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { HttpError } from "@/modules/platform/http-error";
import { onBus, publish } from "@/modules/platform/cluster/bus";
import { CHAT_TEXTS, chatRole, EMOJI_ONLY, uuid } from "./chat-access";
import { presenceStates, type SourceState } from "./presence";
import type { Identity } from "@/modules/shared/types";

export const ACTIVE_MS = 5 * 60_000;
export const RECENT_MS = 15 * 60_000;
// A live tab counts this long after it was last seen (its stream renews it).
export const LIVE_MS = 90_000;
const SHARE_EVERY_MS = 30_000;
export const STATUS_LIMITS = { text: 100, emoji: 32, presenceIds: 2000 } as const;

export type PresenceState = "online" | "away" | "offline";
export type Seen = { live: number; active: number };
// `until`: when the meeting or busy time ends; `out`: out of office until
// then (the automatic status from calendars, modules/scheduling/calendar-status.ts).
export type PersonPresence = { state: PresenceState; call?: true; meeting?: true; until?: number; out?: number; dnd?: true; status?: { emoji: string | null; text: string | null } };

// The rule, pure (tests/chat-presence.test.ts).
export function presenceState(seen: Seen | undefined, streams: number, now: number): PresenceState {
  if (!seen) return streams > 0 ? "away" : "offline";
  const live = streams > 0 || now - seen.live < LIVE_MS;
  if (live && now - seen.active < ACTIVE_MS) return "online";
  if (live || now - seen.active < RECENT_MS) return "away";
  return "offline";
}

import { inQuietHours, localMinutes, silencedBy, silencedNow, silencedPeople, statusOf, statusesOf, type StatusRow } from "@/modules/notifications/do-not-disturb";
// Cut out into modules/notifications/do-not-disturb.ts; re-exported for the
// callers that read them here.
export { inQuietHours, localMinutes, silencedBy, silencedNow, silencedPeople };

// ---- Presence in memory ----

const runtime: typeof globalThis & { flowplanChatSeen?: Map<string, Seen>; flowplanChatStreams?: Map<string, number>; flowplanChatShared?: Map<string, number>; flowplanChatPresenceBus?: boolean } = globalThis;
const seen = (runtime.flowplanChatSeen ??= new Map<string, Seen>());
const streams = (runtime.flowplanChatStreams ??= new Map<string, number>());
const shared = (runtime.flowplanChatShared ??= new Map<string, number>());

const presenceUserId = z.string();
function listen() {
  if (runtime.flowplanChatPresenceBus) return;
  runtime.flowplanChatPresenceBus = true;
  onBus("chat-presence", (payload) => {
    if (!z.util.isObject(payload)) return;
    const userId = presenceUserId.safeParse(payload.u);
    if (!userId.success) return;
    merge(userId.data, Number(payload.live) || 0, Number(payload.active) || 0);
  });
}
function merge(userId: string, live: number, active: number) {
  const before = seen.get(userId) ?? { live: 0, active: 0 };
  seen.set(userId, { live: Math.max(before.live, live), active: Math.max(before.active, active) });
  // Older than anything shown: forgotten (a long-running instance).
  if (seen.size > 50_000) for (const [u, s] of seen) if (Date.now() - Math.max(s.live, s.active) > RECENT_MS) seen.delete(u);
}
function share(userId: string, now: number) {
  if (now - (shared.get(userId) ?? 0) < SHARE_EVERY_MS) return;
  shared.set(userId, now);
  if (shared.size > 50_000) for (const [u, at] of shared) if (now - at > SHARE_EVERY_MS) shared.delete(u);
  const s = seen.get(userId);
  if (s) publish("chat-presence", { u: userId, live: s.live, active: s.active });
}
// A tab of the person follows a workspace (modules/app-shell/watch-workspace.ts): there
// until the returned function runs.
export function noteStream(userId: string, now = Date.now()) {
  listen();
  streams.set(userId, (streams.get(userId) ?? 0) + 1);
  merge(userId, now, 0);
  share(userId, now);
  let open = true;
  return () => {
    if (!open) return;
    open = false;
    const left = (streams.get(userId) ?? 1) - 1;
    if (left > 0) streams.set(userId, left);
    else streams.delete(userId);
    merge(userId, Date.now(), 0);
  };
}
// The person works (in the chat): active now.
export function noteActive(userId: string, now = Date.now()) {
  listen();
  merge(userId, 0, now);
  share(userId, now);
}
export function presenceOf(userId: string, now = Date.now()) {
  // An open stream here renews the "live" mark for the other instances.
  if (streams.has(userId)) {
    merge(userId, now, 0);
    share(userId, now);
  }
  return presenceState(seen.get(userId), streams.get(userId) ?? 0, now);
}
// Tests: forget everything.
export function resetPresence() {
  seen.clear();
  streams.clear();
  shared.clear();
}

// ---- "In a meeting" (#953) ----

// What the calendar knows of a person: modules/chat/presence.ts.
export type { SourceState };

// The automatic state on a person's presence. A status set by hand (emoji
// or text) wins: then only a running meeting of the workspace shows, as
// before, without its end. Pure (tests/chat-presence.test.ts).
export function applyAutoStatus(entry: PersonPresence, state: SourceState) {
  const manual = !!entry.status;
  if (state.meeting) entry.meeting = true;
  if (!state.auto || manual) return entry;
  if (state.auto.kind === "out") {
    entry.out = state.auto.until;
    return entry;
  }
  entry.meeting = true;
  entry.until = Math.max(entry.until ?? 0, state.auto.until);
  return entry;
}

// ---- Who sees what ----

// The full members (no guests, not disabled) of a workspace.
const fullMembers = async (workspaceId: string) =>
  (
    await orm
      .select({ id: usersTable.id })
      .from(membersTable)
      .innerJoin(usersTable, eq(usersTable.id, membersTable.user_id))
      .where(
        and(
          eq(membersTable.workspace_id, workspaceId),
          eq(usersTable.disabled, 0),
          notExists(
            orm
              .select({ x: sql`1` })
              .from(workspaceGuestsTable)
              .where(and(eq(workspaceGuestsTable.workspace_id, membersTable.workspace_id), eq(workspaceGuestsTable.user_id, membersTable.user_id))),
          ),
        ),
      )
      .orderBy(asc(usersTable.id))
      .limit(STATUS_LIMITS.presenceIds)
  ).map((r) => r.id);

// GET /api/chat/presence?workspace=: the state of the workspace's full
// members, for a full member of it. Offline people without a status are
// left out. `active`: the asking tab is in use.
export async function workspacePresence(user: Identity, workspaceId: Parameters<typeof uuid.parse>[0], options: { active?: boolean } = {}, now = Date.now()) {
  const wid = uuid.parse(workspaceId);
  if (!(await chatRole(user, wid))) throw new HttpError(403, CHAT_TEXTS.membersOnly);
  if (options.active && !user.apiScope) noteActive(user.id, now);
  const people = await fullMembers(wid);
  const inCall = new Set(
    (
      await orm.selectDistinct({ user_id: callMembersTable.user_id }).from(callMembersTable).innerJoin(callsTable, eq(callsTable.id, callMembersTable.call_id)).where(eq(callsTable.workspace_id, wid))
    ).map((r) => r.user_id),
  );
  // Without the calendar's answer the others still show (no "in a meeting").
  const found = await presenceStates(wid, people, now).catch((error) => {
    console.error("Chat presence: running meetings unreadable", { workspaceId: wid, error });
    return new Map<string, SourceState>();
  });
  const statuses = new Map(
    (people.length ? await statusesOf(people) : []).map((r) => [r.user_id, r]),
  );
  const out: Record<string, PersonPresence> = {};
  for (const person of people) {
    const entry: PersonPresence = { state: presenceOf(person, now) };
    if (inCall.has(person)) entry.call = true;
    const s = statuses.get(person);
    if (s && silencedBy(s, now)) entry.dnd = true;
    if (s && (s.emoji || s.text) && (s.expires_at === null || Number(s.expires_at) > now)) entry.status = { emoji: s.emoji, text: s.text };
    const state = found.get(person);
    if (state) applyAutoStatus(entry, state);
    if (entry.state !== "offline" || Object.keys(entry).length > 1) out[person] = entry;
  }
  return { people: out };
}

// POST /api/chat/presence?workspace=: the asking tab is in use (#1103) –
// any input in the workspace, whatever it shows. Only marks the person
// active (nothing to answer, nothing about the others); a full member of
// the workspace only, as for the GET.
export async function workspaceActive(user: Identity, workspaceId: string | null, now = Date.now()) {
  const wid = uuid.parse(workspaceId);
  const { chatRole } = await import("@/modules/chat/chat-access");
  if (!(await chatRole(user, wid))) throw new HttpError(403, "Der Chat ist nur für Mitglieder des Arbeitsbereichs.");
  if (!user.apiScope) noteActive(user.id, now);
}

// ---- One's own status ----

export type OwnStatus = {
  emoji: string | null;
  text: string | null;
  expiresAt: number | null;
  dndUntil: number | null;
  quiet: { from: number; to: number; timeZone: string } | null;
  // Silenced right now (by hand or the quiet hours).
  silenced: boolean;
};
export async function ownStatus(userId: string, now = Date.now()): Promise<OwnStatus> {
  const s = await statusOf(userId);
  const expired = !!s && s.expires_at !== null && Number(s.expires_at) <= now;
  return {
    emoji: s && !expired ? s.emoji : null,
    text: s && !expired ? s.text : null,
    expiresAt: s && !expired && s.expires_at !== null ? Number(s.expires_at) : null,
    dndUntil: s?.dnd_until && Number(s.dnd_until) > now ? Number(s.dnd_until) : null,
    quiet: s && s.quiet_from !== null && s.quiet_to !== null ? { from: Number(s.quiet_from), to: Number(s.quiet_to), timeZone: s.time_zone || "UTC" } : null,
    silenced: silencedBy(s, now),
  };
}

const emoji = z
  .string()
  .max(STATUS_LIMITS.emoji)
  .regex(EMOJI_ONLY, "Nur ein Emoji.");
const minutes = z.number().int().min(0).max(1439);
const timeZone = z
  .string()
  .max(64)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, "Ungültige Zeitzone.");
const YEAR = 366 * 86_400_000;

async function upsert(userId: string, values: Partial<Omit<StatusRow, "user_id" | "updated_at">>, now: number) {
  const entries = Object.entries(values);
  const excluded = (c: string) => sql.raw(`excluded."${c}"`);
  await orm
    .insert(userStatusTable)
    .values({ user_id: userId, ...Object.fromEntries(entries.map(([c, value]) => [c, value ?? null])), updated_at: now })
    .onConflictDoUpdate({ target: userStatusTable.user_id, set: { ...Object.fromEntries(entries.map(([c]) => [c, excluded(c)])), updated_at: excluded("updated_at") } });
}

// chat.status: the custom status (emoji and text; null clears it), with an
// optional end; chat.dnd: do not disturb until (null: off); chat.quiet:
// the daily quiet hours (null: none).
const setStatusInput = z.object({
  emoji: emoji.nullable().optional(),
  text: z.string().trim().max(STATUS_LIMITS.text).nullable().optional(),
  expiresAt: z.number().int().nullable().optional(),
});
export async function setStatus(user: Identity, input: Parameters<typeof setStatusInput.parse>[0], now = Date.now()) {
  const b = setStatusInput.parse(input);
  if (b.text && /[^ -\uffff]|[<>]/.test(b.text)) throw new HttpError(400, "Ungültige Eingabe.");
  if (b.expiresAt !== undefined && b.expiresAt !== null && (b.expiresAt <= now || b.expiresAt > now + YEAR))
    throw new HttpError(400, "Wähle ein Ende zwischen jetzt und einem Jahr.");
  const clear = !b.emoji && !b.text;
  await upsert(user.id, { emoji: clear ? null : (b.emoji ?? null), text: clear ? null : b.text || null, expires_at: clear ? null : (b.expiresAt ?? null) }, now);
  return await ownStatus(user.id, now);
}
const setDoNotDisturbInput = z.object({ until: z.number().int().nullable() });
export async function setDoNotDisturb(user: Identity, input: Parameters<typeof setDoNotDisturbInput.parse>[0], now = Date.now()) {
  const b = setDoNotDisturbInput.parse(input);
  if (b.until !== null && (b.until <= now || b.until > now + YEAR)) throw new HttpError(400, "Wähle ein Ende zwischen jetzt und einem Jahr.");
  await upsert(user.id, { dnd_until: b.until }, now);
  return await ownStatus(user.id, now);
}
const setQuietHoursInput = z.object({ quiet: z.object({ from: minutes, to: minutes, timeZone }).nullable() });
export async function setQuietHours(user: Identity, input: Parameters<typeof setQuietHoursInput.parse>[0], now = Date.now()) {
  const b = setQuietHoursInput.parse(input);
  if (b.quiet && b.quiet.from === b.quiet.to) throw new HttpError(400, "Beginn und Ende der Ruhezeit sind gleich.");
  await upsert(user.id, { quiet_from: b.quiet?.from ?? null, quiet_to: b.quiet?.to ?? null, time_zone: b.quiet?.timeZone ?? null }, now);
  return await ownStatus(user.id, now);
}
