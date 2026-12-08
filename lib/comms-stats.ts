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
//               - when a call ends (lib/calls/call-features.ts
//                 afterCallChange): one call, its seconds, its largest size
//                 (people and guests at once), media server, captions, and
//                 whether a browser reported a TURN relay. What a running
//                 call needs until then is in metrics_calls_open (updated
//                 on every change of the call, removed when it is counted;
//                 the DELETE claims it, so a call counts once). The day is
//                 the day it ended.
//               - a chat message sent (lib/chat.ts sendMessage): one
//                 message, and one active conversation when it is the
//                 conversation's first message that day.
//               - transcription settled (lib/transcription-quota.ts): its
//                 seconds (voice notes, recordings, captions alike).
//               - once a minute (lib/metrics-worker.ts → sampleComms): the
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
// Collected only while the usage statistics are on (lib/metrics.ts – the
// switch under Überwachung → Statistik, FLOWPLAN_METRICS=off); deleting them
// deletes these too. The live numbers and the health show either way.
import { all, one, run, sql } from "./db";
import { localDay, metricsEnabled, metricsSetting } from "./metrics";
import type { Identity } from "./types";

const MINUTE = 60_000,
  HOUR = 3_600_000,
  DAY = 86_400_000;
export const COMMS_KEEP_DAYS = 365;

const COUNTERS = [
  "calls",
  "call_seconds",
  "call_people",
  "call_guests",
  "calls_media_server",
  "calls_captions",
  "calls_ice",
  "calls_relay",
  "recordings",
  "recording_bytes",
  "transcribed_seconds",
  "chat_messages",
  "active_channels",
] as const;
type Counter = (typeof COUNTERS)[number];
type Counts = Partial<Record<Counter, number>>;

// Adds to the day's counters (one statement, created when missing).
async function add(day: string, counts: Counts) {
  const keys = COUNTERS.filter((k) => Number(counts[k]) > 0);
  if (!keys.length) return;
  await run(
    `INSERT INTO metrics_comms_day(day,${keys.join(",")}) VALUES(?,${keys.map(() => "?").join(",")}) ON CONFLICT(day) DO UPDATE SET ${keys.map((k) => `${k}=metrics_comms_day.${k}+excluded.${k}`).join(",")}`,
    day,
    ...keys.map((k) => Math.round(Number(counts[k]))),
  );
}
// Raises the day's maxima (peaks, recordings refreshed from their table).
async function raise(day: string, values: Partial<Record<"peak_calls" | "peak_people" | "recordings" | "recording_bytes" | "last_relay_at", number>>) {
  const keys = Object.keys(values).filter((k) => Number.isFinite(values[k as keyof typeof values])) as (keyof typeof values)[];
  if (!keys.length) return;
  await run(
    `INSERT INTO metrics_comms_day(day,${keys.join(",")}) VALUES(?,${keys.map(() => "?").join(",")}) ON CONFLICT(day) DO UPDATE SET ${keys.map((k) => `${k}=${sql.greatest(`COALESCE(metrics_comms_day.${k},0)`, `excluded.${k}`)}`).join(",")}`,
    day,
    ...keys.map((k) => Math.round(Number(values[k]))),
  );
}

/* ---------- Counting ---------- */

type OpenRow = { call_id: string; started_at: number; seen_at: number; peak_people: number; peak_guests: number; media_server: number | null; captions: number; ice: number; relay: number };

// After every change of a call (lib/calls/call-features.ts): its largest
// size so far and captions; at its end it is counted.
export async function noteCallChanged(row: { id: string; started_at: number; captions?: string | null }, ended: boolean, now = Date.now()) {
  if (!metricsEnabled()) return;
  if (ended) return void (await finishCall(row.id, now));
  const members = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM call_members WHERE call_id=?", row.id))?.n || 0);
  const { extraParticipants } = await import("./calls/extras");
  const guests = (await extraParticipants(row.id).catch(() => [])).length;
  await run(
    `INSERT INTO metrics_calls_open(call_id,started_at,seen_at,peak_people,peak_guests,captions) VALUES(?,?,?,?,?,?) ON CONFLICT(call_id) DO UPDATE SET seen_at=excluded.seen_at,peak_people=${sql.greatest("metrics_calls_open.peak_people", "excluded.peak_people")},peak_guests=${sql.greatest("metrics_calls_open.peak_guests", "excluded.peak_guests")},captions=${sql.greatest("metrics_calls_open.captions", "excluded.captions")}`,
    row.id,
    Number(row.started_at) || now,
    now,
    members + guests,
    guests,
    row.captions ? 1 : 0,
  );
}

// Counts a call that ended at `end` – once: only who removes its open row.
// A call without one (the statistics were switched on while it ran) is
// left out.
export async function finishCall(callId: string, end = Date.now()) {
  const open = await one<OpenRow>("SELECT * FROM metrics_calls_open WHERE call_id=?", callId);
  if (!open) return false;
  if (!(await run("DELETE FROM metrics_calls_open WHERE call_id=?", callId)).changes) return false;
  if (!metricsEnabled()) return false;
  const { mediaServerConfigured } = await import("./calls/media-config");
  const mediaServer = open.media_server === null || open.media_server === undefined ? (mediaServerConfigured() ? 1 : 0) : Number(open.media_server) ? 1 : 0;
  await add(localDay(end), {
    calls: 1,
    call_seconds: Math.max(0, Math.round((end - Number(open.started_at)) / 1000)),
    call_people: Math.max(1, Number(open.peak_people) || 0),
    call_guests: Number(open.peak_guests) || 0,
    calls_media_server: mediaServer,
    calls_captions: Number(open.captions) ? 1 : 0,
    calls_ice: Number(open.ice) ? 1 : 0,
    calls_relay: Number(open.relay) ? 1 : 0,
  });
  return true;
}

// A browser's report of its connection (POST /api/calls/ice), once per
// call: over a TURN relay or not, peer to peer or through the media
// server. Only these two facts – no address, no candidate.
export type IceReport = { relay: boolean; transport: "mesh" | "livekit" };
export async function noteIceReport(callId: string, report: IceReport, now = Date.now()) {
  if (!metricsEnabled()) return false;
  const call = await one<{ started_at: number }>("SELECT started_at FROM calls WHERE id=?", callId);
  if (!call) return false;
  const server = report.transport === "livekit" ? 1 : 0;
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

// A chat message sent (lib/chat.ts): `previousAt` is the conversation's
// last message before this one – another day (or none) makes it an
// active conversation of today.
export async function noteChatMessage(previousAt: number | null | undefined, now = Date.now()) {
  if (!metricsEnabled()) return;
  const day = localDay(now);
  const first = previousAt === null || previousAt === undefined || !Number(previousAt) || localDay(Number(previousAt)) !== day;
  await add(day, { chat_messages: 1, active_channels: first ? 1 : 0 });
}

// Seconds of audio a transcription service took (lib/transcription-quota.ts).
export async function noteTranscriptionSeconds(seconds: number, now = Date.now()) {
  if (!metricsEnabled() || !(seconds > 0)) return;
  await add(localDay(now), { transcribed_seconds: seconds });
}

/* ---------- Once a minute ---------- */

const startOfDay = (ms: number) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const runtime = globalThis as { flowplanCommsSwept?: number };

export async function sweepComms(now = Date.now()) {
  await run("DELETE FROM metrics_comms_day WHERE day<?", localDay(now - COMMS_KEEP_DAYS * DAY));
}

// The worker's minute (lib/metrics-worker.ts): peaks, recordings, calls
// that ended unseen; the year's end once a day.
export async function sampleComms(now = Date.now()) {
  if (now - (runtime.flowplanCommsSwept ?? 0) >= DAY) {
    await sweepComms(now);
    runtime.flowplanCommsSwept = now;
  }
  if (!metricsEnabled()) {
    await run("DELETE FROM metrics_calls_open");
    return;
  }
  const live = await liveCalls(now);
  await raise(localDay(now), { peak_calls: live.calls, peak_people: live.people });
  // Calls whose end nobody announced (the server stopped, a stale call
  // removed on the next join): counted at their last change.
  const orphans = await all<{ call_id: string; seen_at: number }>("SELECT o.call_id,o.seen_at FROM metrics_calls_open o WHERE NOT EXISTS (SELECT 1 FROM calls c WHERE c.id=o.call_id)");
  for (const o of orphans) await finishCall(o.call_id, Number(o.seen_at));
  // Recordings asked for today and yesterday that recorded, and their files.
  for (const from of [startOfDay(now), startOfDay(startOfDay(now) - HOUR)]) {
    const to = startOfDay(from + DAY + 2 * HOUR);
    const r = await one<{ n: number; bytes: number | null }>(
      "SELECT COUNT(*) n,SUM(f.size) bytes FROM call_recordings r LEFT JOIN files f ON f.id=r.file_id WHERE r.requested_at>=? AND r.requested_at<? AND r.started_at IS NOT NULL",
      from,
      to,
    );
    if (Number(r?.n)) await raise(localDay(from), { recordings: Number(r?.n), recording_bytes: Number(r?.bytes) || 0 });
  }
}

/* ---------- Reading ---------- */

// Running calls and the people in them (accounts on their main device and
// guests seen within the call's stale time).
async function liveCalls(now: number) {
  const calls = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM calls"))?.n || 0);
  if (!calls) return { calls: 0, people: 0, guests: 0 };
  const members = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM call_members"))?.n || 0);
  const { STALE_MS } = await import("./calls/store");
  const guests = Number(
    (await one<{ n: number }>("SELECT COUNT(*) n FROM sched_guests g WHERE g.state='incall' AND g.seen_at>=? AND g.call_id IN (SELECT id FROM calls)", now - STALE_MS))?.n || 0,
  );
  return { calls, people: members + guests, guests };
}

export async function commsLive(now = Date.now()) {
  const { calls, people, guests } = await liveCalls(now);
  const { mediaServerConfigured } = await import("./calls/media-config");
  // Through the media server: as the browsers reported it, else what the
  // instance offers.
  const reported = await all<{ media_server: number | null }>("SELECT o.media_server FROM metrics_calls_open o WHERE o.media_server IS NOT NULL AND o.call_id IN (SELECT id FROM calls)");
  const unknown = Math.max(0, calls - reported.length);
  const viaServer = reported.filter((r) => Number(r.media_server)).length + (mediaServerConfigured() ? unknown : 0);
  const count = async (q: string, ...p: (string | number)[]) => Number((await one<{ n: number | null }>(q, ...p))?.n || 0);
  return {
    calls,
    people,
    guests,
    mediaServer: Math.min(calls, viaServer),
    peerToPeer: Math.max(0, calls - viaServer),
    recordings: await count("SELECT COUNT(*) n FROM call_recordings WHERE status IN ('recording','stopping')"),
    captions: await count("SELECT COUNT(*) n FROM calls WHERE captions IS NOT NULL"),
    // The files of recordings kept now (their retention removes them).
    recordingBytes: await count("SELECT SUM(f.size) n FROM call_recordings r JOIN files f ON f.id=r.file_id"),
    chatLastHour: await count("SELECT COUNT(*) n FROM chat_messages WHERE created_at>=?", now - HOUR),
    activeChannelsToday: await count("SELECT COUNT(*) n FROM chat_channels WHERE last_message_at>=?", startOfDay(now)),
  };
}
export type CommsLive = Awaited<ReturnType<typeof commsLive>>;

// The local Whisper (CALLS_WHISPER_URL, or WHISPER_URL without a key): any
// HTTP answer below 500 counts as reachable. At most once a minute.
type WhisperPing = { at: number; url: string; ok: boolean; ms: number };
const pings = globalThis as { flowplanWhisperPing?: WhisperPing };
async function whisperHealth(now: number) {
  const { localTranscriber } = await import("./calls/transcription");
  const local = localTranscriber();
  if (!local) return { configured: false, reachable: null as boolean | null, ms: null as number | null };
  const last = pings.flowplanWhisperPing;
  if (last && last.url === local.url && now - last.at < MINUTE) return { configured: true, reachable: last.ok, ms: last.ms };
  const started = Date.now();
  let ok = false;
  try {
    const res = await fetch(`${local.url}/health`, { signal: AbortSignal.timeout(5000), redirect: "manual" });
    ok = res.status < 500;
    await res.body?.cancel().catch(() => {});
  } catch {
    ok = false;
  }
  const ping = { at: now, url: local.url, ok, ms: Date.now() - started };
  pings.flowplanWhisperPing = ping;
  return { configured: true, reachable: ok, ms: ping.ms };
}

export async function commsHealth(now = Date.now()) {
  const { mediaServerHealth } = await import("./calls/media-status");
  const { instanceSettings } = await import("./instance-settings");
  const { iceConfig, isGoogleStun } = await import("./calls/turn");
  const { callFailures } = await import("./calls/failures");
  const media = await mediaServerHealth((await instanceSettings()).callTranscription, now);
  const ice = iceConfig();
  const stun = ice.iceServers.flatMap((s) => s.urls).filter((u) => /^stuns?:/.test(u));
  const lastRelay = await one<{ at: number | null }>("SELECT MAX(last_relay_at) at FROM metrics_comms_day");
  return {
    livekit: { configured: media.configured, reachable: media.reachable, ms: media.ms, version: media.version, rooms: media.rooms, recording: media.recording },
    turn: {
      configured: ice.turn,
      stun: (!stun.length ? "none" : stun.some(isGoogleStun) ? "google" : "own") as "none" | "google" | "own",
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
  const rows = await all<DayRow>(
    `SELECT day,${[...COUNTERS, "peak_calls", "peak_people"].join(",")} FROM metrics_comms_day WHERE day>=? ORDER BY day`,
    first,
  );
  const grouped = new Map<string, DayRow[]>(keys.map((k) => [k, []]));
  for (const r of rows) grouped.get(of(r.day))?.push(r);
  const since = (await one<{ day: string | null }>("SELECT MIN(day) AS day FROM metrics_comms_day"))?.day ?? null;
  return { range, keepDays: COMMS_KEEP_DAYS, since, buckets: keys.map((k) => bucket(k, grouped.get(k)!)), total: bucket("total", rows) };
}

// GET /api/admin/monitoring?view=comms: administrators only.
export async function commsStatsFor(user: Identity, range: CommsRange = "day", now = Date.now()) {
  const { requireOpsAdmin } = await import("./admin-ops");
  requireOpsAdmin(user);
  const setting = await metricsSetting();
  const [live, health, history] = await Promise.all([commsLive(now), commsHealth(now), commsHistory(range, now)]);
  return { at: now, collecting: { enabled: setting.enabled, locked: setting.locked }, live, health, history };
}
export type CommsStats = Awaited<ReturnType<typeof commsStatsFor>>;

// The same numbers for Prometheus (lib/instance-ops.ts, the leader only):
// what runs now and today's counts.
export async function commsPrometheus(now = Date.now()) {
  const live = await commsLive(now);
  const health = await commsHealth(now);
  const today = await one<Record<string, number>>("SELECT * FROM metrics_comms_day WHERE day=?", localDay(now));
  const n = (k: string) => Number(today?.[k]) || 0;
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
