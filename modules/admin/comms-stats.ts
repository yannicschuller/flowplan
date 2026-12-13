// Statistics of chat and calls for the instance's monitoring
// (Administration → Überwachung → Chat & Anrufe,
// #settings/instance/monitoring/chat-calls; GET /api/admin/monitoring
// ?view=comms&range=day|week|month, administrators only).
//
// Numbers only – no person, name, call, conversation, workspace or
// content, neither stored nor answered.
//
//   Live      read from the tables a running call and the chat keep anyway:
//             running calls, the people in them (of which guests), peer to
//             peer or through the media server, running recordings, calls
//             with captions on, chat messages of the last hour and
//             conversations with a message today; the health of the media
//             server (LiveKit), TURN and the local Whisper.
//   History   one row per local day in metrics_comms_day (schema 191),
//             kept COMMS_KEEP_DAYS, shown per day, week or month:
//               - when a call ends (modules/calls/call-features.ts
//                 afterCallChange): one call, its seconds, its largest size
//                 (people and guests at once), media server, captions, and
//                 whether a browser reported a TURN relay. What a running
//                 call needs until then is in metrics_calls_open (updated
//                 on every change of the call, removed when it is counted;
//                 the DELETE claims it, so a call counts once). The day is
//                 the day it ended.
//               - a chat message sent (modules/chat/chat-messages.ts sendMessage): one
//                 message, and one active conversation when it is the
//                 conversation's first message that day.
//               - transcription settled (modules/transcription/transcription-quota.ts): its
//                 seconds (voice notes, recordings, captions alike).
//               - once a minute (modules/admin/metrics-worker.ts → sampleComms): the
//                 most calls and people at once, today's and yesterday's
//                 recordings and their bytes (from call_recordings, which
//                 its own retention empties later), calls that ended
//                 without being counted (the server stopped meanwhile – at
//                 their last change), and once a day rows older than a year
//                 go.
//             Never derived from call_history (kept CALL_HISTORY_DAYS) or
//             other per-person tables.
//   TURN      the browser reports once per call whether its selected ICE
//             candidate pair runs over a relay (POST /api/calls/ice
//             { relay, transport }): a boolean, never an address.
//
// Collected only while the usage statistics are on (modules/platform/metrics.ts – the
// switch under Überwachung → Statistik, FLOWPLAN_METRICS=off); deleting them
// deletes these too. The live numbers and the health show either way.
import { and, asc, count, eq, gte, inArray, isNotNull, lt, max, min, notExists, sql as q } from "drizzle-orm";
import { run, sql } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { callMembersTable } from "@/modules/platform/db-schema/call-members";
import { callRecordingsTable } from "@/modules/platform/db-schema/call-recordings";
import { callsTable } from "@/modules/platform/db-schema/calls";
import { chatChannelsTable } from "@/modules/platform/db-schema/chat-channels";
import { chatMessagesTable } from "@/modules/platform/db-schema/chat-messages";
import { filesTable } from "@/modules/platform/db-schema/files";
import { schedGuestsTable } from "@/modules/platform/db-schema/sched-guests";
import { metricsCallsOpenTable } from "@/modules/platform/db-schema/metrics-calls-open";
import { add, cd, type Counter } from "./comms-counters";
import { localDay, metricsEnabled, metricsSetting } from "@/modules/platform/metrics";
import { requireOpsAdmin } from "@/modules/workspaces/ops-admin";
import { STALE_MS } from "@/modules/shared/call-stale";
import type { Identity } from "@/modules/shared/types";

const MINUTE = 60_000,
  HOUR = 3_600_000,
  DAY = 86_400_000;
export const COMMS_KEEP_DAYS = 365;

export { noteTranscriptionSeconds } from "./comms-counters";
const open = metricsCallsOpenTable,
  calls = callsTable;
// The first number of a one-row read (COUNT, SUM), 0 for none or NULL.
export const firstNumber = async (rows: Promise<{ n: unknown }[]>) => Number((await rows)[0]?.n || 0);

// Raises the day's maxima (peaks, recordings refreshed from their table).
// Raw: sql.greatest is dialect SQL (MAX on SQLite, greatest on PostgreSQL).
async function raise(day: string, values: Partial<Record<"peak_calls" | "peak_people" | "recordings" | "recording_bytes" | "last_relay_at", number>>) {
  const entries = Object.entries(values).filter(([, value]) => Number.isFinite(value));
  const keys = entries.map(([key]) => key);
  if (!keys.length) return;
  await run(
    `INSERT INTO metrics_comms_day(day,${keys.join(",")}) VALUES(?,${keys.map(() => "?").join(",")}) ON CONFLICT(day) DO UPDATE SET ${keys.map((k) => `${k}=${sql.greatest(`COALESCE(metrics_comms_day.${k},0)`, `excluded.${k}`)}`).join(",")}`,
    day,
    ...entries.map(([, value]) => Math.round(Number(value))),
  );
}

/* ---------- Counting ---------- */

// Counts a call that ended at `end` – once: only who removes its open row.
// A call without one (the statistics were switched on while it ran) is
// left out.
export async function finishCall(callId: string, end = Date.now()) {
  const [row] = await orm.select().from(open).where(eq(open.call_id, callId)).limit(1);
  if (!row) return false;
  if (!(await changes(orm.delete(open).where(eq(open.call_id, callId))))) return false;
  if (!metricsEnabled()) return false;
  const { mediaServerConfigured } = await import("@/modules/instance/media-config");
  const mediaServer = row.media_server === null || row.media_server === undefined ? (mediaServerConfigured() ? 1 : 0) : Number(row.media_server) ? 1 : 0;
  await add(localDay(end), {
    calls: 1,
    call_seconds: Math.max(0, Math.round((end - Number(row.started_at)) / 1000)),
    call_people: Math.max(1, Number(row.peak_people) || 0),
    call_guests: Number(row.peak_guests) || 0,
    calls_media_server: mediaServer,
    calls_captions: Number(row.captions) ? 1 : 0,
    calls_ice: Number(row.ice) ? 1 : 0,
    calls_relay: Number(row.relay) ? 1 : 0,
  });
  return true;
}

// A browser's report of its connection (POST /api/calls/ice), once per
// call: over a TURN relay or not, peer to peer or through the media
// server. Only these two facts – no address, no candidate.
export type IceReport = { relay: boolean; transport: "mesh" | "livekit" };
export async function noteIceReport(callId: string, report: IceReport, now = Date.now()) {
  if (!metricsEnabled()) return false;
  const [call] = await orm.select({ started_at: calls.started_at }).from(calls).where(eq(calls.id, callId)).limit(1);
  if (!call) return false;
  const server = report.transport === "livekit" ? 1 : 0;
  // Raw: sql.greatest is dialect SQL (MAX on SQLite, greatest on PostgreSQL).
  await run(
    `INSERT INTO metrics_calls_open(call_id,started_at,seen_at,ice,relay,media_server) VALUES(?,?,?,1,?,?) ON CONFLICT(call_id) DO UPDATE SET ice=1,relay=${sql.greatest("metrics_calls_open.relay", "excluded.relay")},media_server=${sql.greatest("COALESCE(metrics_calls_open.media_server,0)", "excluded.media_server")}`,
    callId,
    Number(call.started_at) || now,
    now,
    report.relay ? 1 : 0,
    server,
  );
  if (report.relay) await raise(localDay(now), { last_relay_at: now });
  return true;
}

// A chat message sent (modules/chat/chat-messages.ts sendMessage): `previousAt` is the conversation's
// last message before this one – another day (or none) makes it an
// active conversation of today.
export async function noteChatMessage(previousAt: number | null | undefined, now = Date.now()) {
  if (!metricsEnabled()) return;
  const day = localDay(now);
  const first = previousAt === null || previousAt === undefined || !Number(previousAt) || localDay(Number(previousAt)) !== day;
  await add(day, { chat_messages: 1, active_channels: first ? 1 : 0 });
}

/* ---------- Once a minute ---------- */

const startOfDay = (ms: number) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const runtime: typeof globalThis & { flowplanCommsSwept?: number } = globalThis;

export async function sweepComms(now = Date.now()) {
  await orm.delete(cd).where(lt(cd.day, localDay(now - COMMS_KEEP_DAYS * DAY)));
}

// The worker's minute (modules/admin/metrics-worker.ts): peaks, recordings, calls
// that ended unseen; the year's end once a day.
export async function sampleComms(now = Date.now()) {
  if (now - (runtime.flowplanCommsSwept ?? 0) >= DAY) {
    await sweepComms(now);
    runtime.flowplanCommsSwept = now;
  }
  if (!metricsEnabled()) {
    await orm.delete(open);
    return;
  }
  const live = await liveCalls(now);
  await raise(localDay(now), { peak_calls: live.calls, peak_people: live.people });
  // Calls whose end nobody announced (the server stopped, a stale call
  // removed on the next join): counted at their last change.
  const orphans = await orm
    .select({ call_id: open.call_id, seen_at: open.seen_at })
    .from(open)
    .where(notExists(orm.select({ x: q`1` }).from(calls).where(eq(calls.id, open.call_id))));
  for (const o of orphans) await finishCall(o.call_id, Number(o.seen_at));
  // Recordings asked for today and yesterday that recorded, and their files.
  for (const from of [startOfDay(now), startOfDay(startOfDay(now) - HOUR)]) {
    const to = startOfDay(from + DAY + 2 * HOUR);
    const r = callRecordingsTable,
      f = filesTable;
    const [rec] = await orm
      // SUM as the driver gives it (Drizzle's sum() would make it text).
      .select({ n: count(), bytes: q<number | null>`sum(${f.size})` })
      .from(r)
      .leftJoin(f, eq(f.id, r.file_id))
      .where(and(gte(r.requested_at, from), lt(r.requested_at, to), isNotNull(r.started_at)));
    if (Number(rec?.n)) await raise(localDay(from), { recordings: Number(rec?.n), recording_bytes: Number(rec?.bytes) || 0 });
  }
}

/* ---------- Reading ---------- */

// Running calls and the people in them (accounts on their main device and
// guests seen within the call's stale time).
async function liveCalls(now: number) {
  const running = await firstNumber(orm.select({ n: count() }).from(calls));
  if (!running) return { calls: 0, people: 0, guests: 0 };
  const members = await firstNumber(orm.select({ n: count() }).from(callMembersTable));
  const g = schedGuestsTable;
  const guests = await firstNumber(
    orm
      .select({ n: count() })
      .from(g)
      .where(and(eq(g.state, "incall"), gte(g.seen_at, now - STALE_MS), inArray(g.call_id, orm.select({ id: calls.id }).from(calls)))),
  );
  return { calls: running, people: members + guests, guests };
}

export async function commsLive(now = Date.now()) {
  const { calls: running, people, guests } = await liveCalls(now);
  const { mediaServerConfigured } = await import("@/modules/instance/media-config");
  // Through the media server: as the browsers reported it, else what the
  // instance offers.
  const reported = await orm
    .select({ media_server: open.media_server })
    .from(open)
    .where(and(isNotNull(open.media_server), inArray(open.call_id, orm.select({ id: calls.id }).from(calls))));
  const unknown = Math.max(0, running - reported.length);
  const viaServer = reported.filter((r) => Number(r.media_server)).length + (mediaServerConfigured() ? unknown : 0);
  const r = callRecordingsTable,
    f = filesTable,
    m = chatMessagesTable,
    c = chatChannelsTable;
  return {
    calls: running,
    people,
    guests,
    mediaServer: Math.min(running, viaServer),
    peerToPeer: Math.max(0, running - viaServer),
    recordings: await firstNumber(orm.select({ n: count() }).from(r).where(inArray(r.status, ["recording", "stopping"]))),
    captions: await firstNumber(orm.select({ n: count() }).from(calls).where(isNotNull(calls.captions))),
    // The files of recordings kept now (their retention removes them).
    recordingBytes: await firstNumber(orm.select({ n: q`sum(${f.size})` }).from(r).innerJoin(f, eq(f.id, r.file_id))),
    chatLastHour: await firstNumber(orm.select({ n: count() }).from(m).where(gte(m.created_at, now - HOUR))),
    activeChannelsToday: await firstNumber(orm.select({ n: count() }).from(c).where(gte(c.last_message_at, startOfDay(now)))),
  };
}
export type CommsLive = Awaited<ReturnType<typeof commsLive>>;

// The local Whisper (CALLS_WHISPER_URL, or WHISPER_URL without a key): any
// HTTP answer below 500 counts as reachable. At most once a minute.
type WhisperPing = { at: number; url: string; ok: boolean; ms: number };
const pings: typeof globalThis & { flowplanWhisperPing?: WhisperPing } = globalThis;
async function whisperHealth(now: number): Promise<{ configured: boolean; reachable: boolean | null; ms: number | null }> {
  const { localTranscriber } = await import("@/modules/shared/call-transcription");
  const local = localTranscriber();
  if (!local) return { configured: false, reachable: null, ms: null };
  const last = pings.flowplanWhisperPing;
  if (last && last.url === local.url && now - last.at < MINUTE) return { configured: true, reachable: last.ok, ms: last.ms };
  const started = Date.now();
  let ok = false;
  try {
    const res = await fetch(`${local.url}/health`, { signal: AbortSignal.timeout(5000), redirect: "manual" });
    const reachable = res.status < 500;
    const cancellation = res.body?.cancel();
    try {
      await cancellation;
    } catch {}
    ok = reachable;
  } catch {
    ok = false;
  }
  const ping = { at: now, url: local.url, ok, ms: Date.now() - started };
  pings.flowplanWhisperPing = ping;
  return { configured: true, reachable: ok, ms: ping.ms };
}

export async function commsHealth(now = Date.now()) {
  const { mediaServerHealth } = await import("@/modules/instance/media-status");
  const { instanceSettings } = await import("@/modules/instance/instance-settings");
  const { iceConfig, isGoogleStun } = await import("@/modules/instance/turn");
  const { callFailures } = await import("@/modules/instance/call-failures");
  const media = await mediaServerHealth((await instanceSettings()).callTranscription, now);
  const ice = iceConfig();
  const stun = ice.iceServers.flatMap((s) => s.urls).filter((u) => /^stuns?:/.test(u));
  const [lastRelay] = await orm.select({ at: max(cd.last_relay_at) }).from(cd);
  const stunProvider = (): "none" | "google" | "own" => !stun.length ? "none" : stun.some(isGoogleStun) ? "google" : "own";
  return {
    livekit: { configured: media.configured, reachable: media.reachable, ms: media.ms, version: media.version, rooms: media.rooms, recording: media.recording },
    turn: {
      configured: ice.turn,
      stun: stunProvider(),
      // The last connection a browser reported over a relay (null: none in a year).
      lastRelayAt: lastRelay?.at ? Number(lastRelay.at) : null,
      failed7d: await callFailures(now, 7),
    },
    whisper: { ...(await whisperHealth(now)), transcription: media.transcription },
  };
}
export type CommsHealth = Awaited<ReturnType<typeof commsHealth>>;

export type CommsRange = "day" | "week" | "month";
export const COMMS_RANGES: CommsRange[] = ["day", "week", "month"];
type DayRow = Record<Counter | "peak_calls" | "peak_people", number> & { day: string };
export type CommsBucket = {
  // The first day of the bucket ("YYYY-MM-DD"); a month: "YYYY-MM".
  key: string;
  days: number;
  calls: number;
  minutes: number;
  peakCalls: number;
  peakPeople: number;
  avgSize: number | null;
  guests: number;
  mediaServerShare: number | null;
  captionsShare: number | null;
  recordings: number;
  recordingBytes: number;
  transcriptionMinutes: number;
  chatMessages: number;
  // The most conversations with a message on one day of the bucket.
  activeChannels: number;
  relayShare: number | null;
  callsReported: number;
};

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parseDay = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
};
// The buckets of a range, oldest first, and the bucket of a day.
export function bucketsOf(range: CommsRange, now = Date.now()) {
  const today = new Date(now);
  today.setHours(12, 0, 0, 0);
  if (range === "day") {
    const keys = Array.from({ length: 30 }, (_, i) => dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29 + i, 12)));
    return { keys, of: (day: string) => day };
  }
  if (range === "week") {
    // Weeks start on Monday.
    const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7), 12);
    const keys = Array.from({ length: 26 }, (_, i) => dayKey(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - (25 - i) * 7, 12)));
    return {
      keys,
      of: (day: string) => {
        const d = parseDay(day);
        return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7), 12));
      },
    };
  }
  const keys = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(today.getFullYear(), today.getMonth() - 11 + i, 1, 12);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
  return { keys, of: (day: string) => day.slice(0, 7) };
}

const share = (part: number, whole: number) => (whole > 0 ? part / whole : null);
function bucket(key: string, rows: DayRow[]): CommsBucket {
  const sum = (k: Counter) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const max = (k: Counter | "peak_calls" | "peak_people") => rows.reduce((a, r) => Math.max(a, Number(r[k]) || 0), 0);
  const calls = sum("calls");
  return {
    key,
    days: rows.length,
    calls,
    minutes: Math.round(sum("call_seconds") / 60),
    peakCalls: max("peak_calls"),
    peakPeople: max("peak_people"),
    avgSize: calls ? Math.round((sum("call_people") / calls) * 10) / 10 : null,
    guests: sum("call_guests"),
    mediaServerShare: share(sum("calls_media_server"), calls),
    captionsShare: share(sum("calls_captions"), calls),
    recordings: sum("recordings"),
    recordingBytes: sum("recording_bytes"),
    transcriptionMinutes: Math.round(sum("transcribed_seconds") / 60),
    chatMessages: sum("chat_messages"),
    activeChannels: max("active_channels"),
    relayShare: share(sum("calls_relay"), sum("calls_ice")),
    callsReported: sum("calls_ice"),
  };
}

export async function commsHistory(range: CommsRange, now = Date.now()) {
  const { keys, of } = bucketsOf(range, now);
  const first = range === "month" ? `${keys[0]}-01` : keys[0];
  const rows = await orm
    .select({
      day: cd.day, calls: cd.calls, call_seconds: cd.call_seconds, call_people: cd.call_people, call_guests: cd.call_guests,
      calls_media_server: cd.calls_media_server, calls_captions: cd.calls_captions, calls_ice: cd.calls_ice, calls_relay: cd.calls_relay,
      recordings: cd.recordings, recording_bytes: cd.recording_bytes, transcribed_seconds: cd.transcribed_seconds,
      chat_messages: cd.chat_messages, active_channels: cd.active_channels, peak_calls: cd.peak_calls, peak_people: cd.peak_people,
    })
    .from(cd)
    .where(gte(cd.day, first))
    .orderBy(asc(cd.day));
  const grouped = new Map<string, DayRow[]>(keys.map((k) => [k, []]));
  for (const r of rows) grouped.get(of(r.day))?.push(r);
  const since = (await orm.select({ day: min(cd.day) }).from(cd))[0]?.day ?? null;
  return { range, keepDays: COMMS_KEEP_DAYS, since, buckets: keys.map((k) => bucket(k, grouped.get(k)!)), total: bucket("total", rows) };
}

// GET /api/admin/monitoring?view=comms: administrators only.
export async function commsStatsFor(user: Identity, range: CommsRange = "day", now = Date.now()) {
  requireOpsAdmin(user);
  const setting = await metricsSetting();
  const [live, health, history] = await Promise.all([commsLive(now), commsHealth(now), commsHistory(range, now)]);
  return { at: now, collecting: { enabled: setting.enabled, locked: setting.locked }, live, health, history };
}
export type CommsStats = Awaited<ReturnType<typeof commsStatsFor>>;

// The same numbers for Prometheus (modules/admin/instance-ops.ts, the leader only):
// what runs now and today's counts.
export async function commsPrometheus(now = Date.now()) {
  const live = await commsLive(now);
  const health = await commsHealth(now);
  const [today] = await orm.select().from(cd).where(eq(cd.day, localDay(now))).limit(1);
  const n = (k: keyof NonNullable<typeof today>) => Number(today?.[k]) || 0;
  type Family = { name: string; help: string; values: [Record<string, string>, number][] };
  const families: Family[] = [
    { name: "calls_running", help: "Calls running now, by transport (peer to peer or through the media server).", values: [[{ transport: "p2p" }, live.peerToPeer], [{ transport: "media_server" }, live.mediaServer]] },
    { name: "call_participants", help: "People in running calls, by kind (accounts and guests).", values: [[{ kind: "account" }, live.people - live.guests], [{ kind: "guest" }, live.guests]] },
    { name: "call_recordings_running", help: "Call recordings running now.", values: [[{}, live.recordings]] },
    { name: "calls_captions", help: "Running calls with live captions on.", values: [[{}, live.captions]] },
    { name: "call_recording_bytes", help: "Bytes of the call recordings kept now.", values: [[{}, live.recordingBytes]] },
    { name: "chat_messages_last_hour", help: "Chat messages sent in the last hour.", values: [[{}, live.chatLastHour]] },
    { name: "chat_channels_active_today", help: "Conversations with a message today (server time zone).", values: [[{}, live.activeChannelsToday]] },
    { name: "calls_today", help: "Calls that ended today (0 while the usage statistics are off).", values: [[{}, n("calls")]] },
    { name: "call_minutes_today", help: "Minutes of the calls that ended today.", values: [[{}, Math.round(n("call_seconds") / 60)]] },
    { name: "calls_peak_today", help: "The most calls at once today (sampled each minute).", values: [[{}, n("peak_calls")]] },
    { name: "call_participants_peak_today", help: "The most people in calls at once today (sampled each minute).", values: [[{}, n("peak_people")]] },
    { name: "calls_relayed_today", help: "Calls of today with a connection over a TURN relay, as the browsers reported it.", values: [[{}, n("calls_relay")]] },
    { name: "transcribed_seconds_today", help: "Seconds of audio transcribed today.", values: [[{}, n("transcribed_seconds")]] },
    { name: "chat_messages_today", help: "Chat messages sent today.", values: [[{}, n("chat_messages")]] },
    { name: "calls_turn_configured", help: "1 when a TURN server is configured (TURN_URLS and TURN_SECRET).", values: [[{}, health.turn.configured ? 1 : 0]] },
  ];
  if (health.livekit.configured) families.push({ name: "calls_media_server_up", help: "1 when the media server (LiveKit) answers.", values: [[{}, health.livekit.reachable ? 1 : 0]] });
  if (health.whisper.configured) families.push({ name: "whisper_up", help: "1 when the local Whisper service answers.", values: [[{}, health.whisper.reachable ? 1 : 0]] });
  return families;
}
