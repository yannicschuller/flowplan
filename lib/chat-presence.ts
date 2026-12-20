// Presence and status in the chat (#951): online, away, in a call, a
// custom status with emoji and do not disturb with quiet hours.
//
// Presence is derived from what exists, never stored:
//   - a tab follows the workspace's live channel (/api/live,
//     lib/workspace-live.ts watchWorkspace): the person is there;
//   - a workspace tab says while someone works in it – any input, whatever
//     it shows (#1103, components/activity-report.ts: POST
//     /api/chat/presence, or GET with active=1 from the chat's views, at
//     most every minute), and every message one sends or reads: they are
//     active.
//   online   a live tab and active within ACTIVE_MS;
//   away     a live tab but idle, or active within RECENT_MS ("recently");
//   offline  otherwise.
//   In a call: in a call of this workspace right now (call_members, #952).
//   In a meeting: a running meeting of the calendar – #953 registers it
//   (registerStatusSource); nothing until then. With it, from calendars:
//   "in a meeting until" and "away until" (out of office) –
//   lib/scheduling/calendar-status.ts.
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
// notifications (lib/push.ts) and the ringing of calls (lib/calls/store.ts:
// the ring is marked quiet – no sound, no push); the inbox still collects.
import { z } from "zod";
import { all, one, run, sql } from "./db";
import { HttpError } from "./auth";
import { onBus, publish } from "./cluster/bus";
import type { Identity } from "./types";

export const ACTIVE_MS = 5 * 60_000;
export const RECENT_MS = 15 * 60_000;
// A live tab counts this long after it was last seen (its stream renews it).
export const LIVE_MS = 90_000;
const SHARE_EVERY_MS = 30_000;
export const STATUS_LIMITS = { text: 100, emoji: 32, presenceIds: 2000 } as const;

export type PresenceState = "online" | "away" | "offline";
export type Seen = { live: number; active: number };
// `until`: when the meeting or busy time ends; `out`: out of office until
// then (the automatic status from calendars, lib/scheduling/calendar-status.ts).
export type PersonPresence = { state: PresenceState; call?: true; meeting?: true; until?: number; out?: number; dnd?: true; status?: { emoji: string | null; text: string | null } };

// The rule, pure (tests/chat-presence.test.ts).
export function presenceState(seen: Seen | undefined, streams: number, now: number): PresenceState {
  if (!seen) return streams > 0 ? "away" : "offline";
  const live = streams > 0 || now - seen.live < LIVE_MS;
  if (live && now - seen.active < ACTIVE_MS) return "online";
  if (live || now - seen.active < RECENT_MS) return "away";
  return "offline";
}

// Minutes after midnight of `now` in `timeZone` (UTC when unknown).
export function localMinutes(now: number, timeZone: string | null | undefined) {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timeZone || "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now));
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
    const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    return (hour % 24) * 60 + minute;
  } catch {
    const d = new Date(now);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  }
}
// Whether `now` lies in the quiet hours from–to (minutes; across midnight
// when from > to; from = to: none).
export function inQuietHours(from: number | null, to: number | null, timeZone: string | null, now: number) {
  if (from === null || to === null || from === to) return false;
  const m = localMinutes(now, timeZone);
  return from < to ? m >= from && m < to : m >= from || m < to;
}
type StatusRow = { user_id: string; emoji: string | null; text: string | null; expires_at: number | null; dnd_until: number | null; quiet_from: number | null; quiet_to: number | null; time_zone: string | null; updated_at: number };
// Do not disturb right now: by hand or by the quiet hours. Pure.
export const silencedBy = (row: Pick<StatusRow, "dnd_until" | "quiet_from" | "quiet_to" | "time_zone"> | undefined, now: number) =>
  !!row && ((row.dnd_until !== null && Number(row.dnd_until) > now) || inQuietHours(row.quiet_from === null ? null : Number(row.quiet_from), row.quiet_to === null ? null : Number(row.quiet_to), row.time_zone, now));
export async function silencedNow(userId: string, now = Date.now()) {
  return silencedBy(await one<StatusRow>("SELECT * FROM user_status WHERE user_id=?", userId), now);
}
// Of these people, those not to be disturbed now.
export async function silencedPeople(userIds: string[], now = Date.now()) {
  if (!userIds.length) return new Set<string>();
  const rows = await all<StatusRow>(`SELECT * FROM user_status WHERE user_id IN ${sql.jsonValues()}`, JSON.stringify(userIds));
  return new Set(rows.filter((r) => silencedBy(r, now)).map((r) => r.user_id));
}

// ---- Presence in memory ----

const runtime = globalThis as { flowplanChatSeen?: Map<string, Seen>; flowplanChatStreams?: Map<string, number>; flowplanChatShared?: Map<string, number>; flowplanChatPresenceBus?: boolean };
const seen = (runtime.flowplanChatSeen ??= new Map());
const streams = (runtime.flowplanChatStreams ??= new Map());
const shared = (runtime.flowplanChatShared ??= new Map());

function listen() {
  if (runtime.flowplanChatPresenceBus) return;
  runtime.flowplanChatPresenceBus = true;
  onBus("chat-presence", (payload) => {
    const p = payload as { u?: unknown; live?: unknown; active?: unknown };
    if (typeof p?.u !== "string") return;
    merge(p.u, Number(p.live) || 0, Number(p.active) || 0);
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
// A tab of the person follows a workspace (lib/workspace-live.ts): there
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

// A source of further states – the calendar's running meetings (#953):
// which of these people of the workspace are in a meeting now, either as
// ids or with what is known: in a meeting (`meeting`, of this workspace),
// and the automatic state from their calendars (`auto`).
export type SourceState = { meeting?: boolean; auto?: { kind: "meeting" | "out"; until: number } };
export type StatusSource = (workspaceId: string, userIds: string[], now: number) => Promise<Iterable<string> | Map<string, SourceState>>;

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
const sources = ((globalThis as { flowplanChatStatusSources?: Set<StatusSource> }).flowplanChatStatusSources ??= new Set());
let schedulingSource: Promise<unknown> | null = null;
export function registerStatusSource(source: StatusSource) {
  sources.add(source);
  return () => void sources.delete(source);
}

// ---- Who sees what ----

const uuid = z.uuid();
// The full members (no guests, not disabled) of a workspace.
const fullMembers = async (workspaceId: string) =>
  (
    await all<{ id: string }>(
      "SELECT u.id FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND u.disabled=0 AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=m.workspace_id AND g.user_id=m.user_id) ORDER BY u.id LIMIT ?",
      workspaceId,
      STATUS_LIMITS.presenceIds,
    )
  ).map((r) => r.id);

// GET /api/chat/presence?workspace=: the state of the workspace's full
// members, for a full member of it. Offline people without a status are
// left out. `active`: the asking tab is in use.
export async function workspacePresence(user: Identity, workspaceId: unknown, options: { active?: boolean } = {}, now = Date.now()) {
  const wid = uuid.parse(workspaceId);
  const { chatRole } = await import("./chat");
  if (!(await chatRole(user, wid))) throw new HttpError(403, "Der Chat ist nur für Mitglieder des Arbeitsbereichs.");
  if (options.active && !user.apiScope) noteActive(user.id, now);
  const people = await fullMembers(wid);
  const inCall = new Set(
    (
      await all<{ user_id: string }>("SELECT DISTINCT m.user_id FROM call_members m JOIN calls c ON c.id=m.call_id WHERE c.workspace_id=?", wid)
    ).map((r) => r.user_id),
  );
  const found = new Map<string, SourceState>();
  // Scheduled meetings (#953) register their source on first use.
  await (schedulingSource ??= import("./scheduling/presence").catch(() => null));
  for (const source of sources)
    try {
      const answer = await source(wid, people, now);
      if (answer instanceof Map)
        for (const [id, state] of answer) {
          const before = found.get(id) ?? {};
          found.set(id, { meeting: before.meeting || state.meeting, auto: state.auto ?? before.auto });
        }
      else for (const id of answer) found.set(id, { ...found.get(id), meeting: true });
    } catch (error) {
      console.error("Chat status source failed", error);
    }
  const statuses = new Map(
    (people.length ? await all<StatusRow>(`SELECT * FROM user_status WHERE user_id IN ${sql.jsonValues()}`, JSON.stringify(people)) : []).map((r) => [r.user_id, r]),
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
export async function workspaceActive(user: Identity, workspaceId: unknown, now = Date.now()) {
  const wid = uuid.parse(workspaceId);
  const { chatRole } = await import("./chat");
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
  const s = await one<StatusRow>("SELECT * FROM user_status WHERE user_id=?", userId);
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
  .regex(/^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator}|\p{Emoji_Modifier}|‍|️)+$/u, "Nur ein Emoji.");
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
  const columns = Object.keys(values) as (keyof typeof values)[];
  await run(
    `INSERT INTO user_status(user_id,${columns.join(",")},updated_at) VALUES(?,${columns.map(() => "?").join(",")},?) ON CONFLICT(user_id) DO UPDATE SET ${columns.map((c) => `${c}=excluded.${c}`).join(",")},updated_at=excluded.updated_at`,
    userId,
    ...columns.map((c) => values[c] ?? null),
    now,
  );
}

// chat.status: the custom status (emoji and text; null clears it), with an
// optional end; chat.dnd: do not disturb until (null: off); chat.quiet:
// the daily quiet hours (null: none).
export async function setStatus(user: Identity, input: unknown, now = Date.now()) {
  const b = z
    .object({
      emoji: emoji.nullable().optional(),
      text: z.string().trim().max(STATUS_LIMITS.text).nullable().optional(),
      expiresAt: z.number().int().nullable().optional(),
    })
    .parse(input);
  if (b.text && /[\u0000-\u001f<>]/.test(b.text)) throw new HttpError(400, "Ungültige Eingabe.");
  if (b.expiresAt !== undefined && b.expiresAt !== null && (b.expiresAt <= now || b.expiresAt > now + YEAR))
    throw new HttpError(400, "Wähle ein Ende zwischen jetzt und einem Jahr.");
  const clear = !b.emoji && !b.text;
  await upsert(user.id, { emoji: clear ? null : (b.emoji ?? null), text: clear ? null : b.text || null, expires_at: clear ? null : (b.expiresAt ?? null) }, now);
  return await ownStatus(user.id, now);
}
export async function setDoNotDisturb(user: Identity, input: unknown, now = Date.now()) {
  const b = z.object({ until: z.number().int().nullable() }).parse(input);
  if (b.until !== null && (b.until <= now || b.until > now + YEAR)) throw new HttpError(400, "Wähle ein Ende zwischen jetzt und einem Jahr.");
  await upsert(user.id, { dnd_until: b.until }, now);
  return await ownStatus(user.id, now);
}
export async function setQuietHours(user: Identity, input: unknown, now = Date.now()) {
  const b = z.object({ quiet: z.object({ from: minutes, to: minutes, timeZone }).nullable() }).parse(input);
  if (b.quiet && b.quiet.from === b.quiet.to) throw new HttpError(400, "Beginn und Ende der Ruhezeit sind gleich.");
  await upsert(user.id, { quiet_from: b.quiet?.from ?? null, quiet_to: b.quiet?.to ?? null, time_zone: b.quiet?.timeZone ?? null }, now);
  return await ownStatus(user.id, now);
}
