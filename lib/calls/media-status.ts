// The media server in the instance's monitoring (#954, Administration →
// Überwachung): configured, reachable (LiveKit's API answers, with the
// rooms running there), its version, recordings and transcription. Numbers
// and states only. The check runs at most once a minute.
//
// LiveKit's server API does not tell its version; the browsers learn it
// when they connect (the join answer's server info) and report it
// (POST /api/calls/server-info) – kept here as "x.y.z" only.
import { one, run } from "../db";
import { mediaServerApi } from "./livekit";
import { callMaxPeople, mediaServerConfig } from "./media-config";
import { effectiveTranscription, transcriptionOptions, type CallTranscription } from "./transcription";

const PING_EVERY_MS = 60_000;
const KEY = "calls-media-version";
type Ping = { at: number; ok: boolean; ms: number; rooms: number | null; error: string | null };
const runtime = globalThis as { flowplanMediaPing?: Ping; flowplanMediaVersion?: string | null };

export const VERSION = /^v?(\d{1,3}\.\d{1,3}\.\d{1,4})$/;
export async function noteMediaServerVersion(value: unknown) {
  const m = typeof value === "string" ? VERSION.exec(value.trim()) : null;
  if (!m || runtime.flowplanMediaVersion === m[1]) return false;
  runtime.flowplanMediaVersion = m[1];
  await run("INSERT INTO instance_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", KEY, JSON.stringify(m[1]));
  return true;
}
async function version() {
  if (runtime.flowplanMediaVersion !== undefined) return runtime.flowplanMediaVersion;
  try {
    const stored = JSON.parse((await one<{ value: string }>("SELECT value FROM instance_settings WHERE key=?", KEY))?.value || "null");
    runtime.flowplanMediaVersion = typeof stored === "string" && VERSION.test(stored) ? stored : null;
  } catch {
    runtime.flowplanMediaVersion = null;
  }
  return runtime.flowplanMediaVersion;
}

async function ping(now: number): Promise<Ping> {
  const last = runtime.flowplanMediaPing;
  if (last && now - last.at < PING_EVERY_MS) return last;
  const api = mediaServerApi();
  const started = Date.now();
  let result: Ping;
  try {
    if (!api) throw new Error("not configured");
    const answer = await Promise.race([api.ping(), new Promise<never>((_, reject) => setTimeout(() => reject(new Error("no answer within 5 s")), 5000).unref?.())]);
    result = { at: now, ok: true, ms: Date.now() - started, rooms: answer.rooms, error: null };
  } catch (error) {
    result = { at: now, ok: false, ms: Date.now() - started, rooms: null, error: String((error as Error)?.message || error).slice(0, 200) };
  }
  runtime.flowplanMediaPing = result;
  return result;
}

export type MediaServerHealth = {
  configured: boolean;
  host: string | null;
  reachable: boolean | null;
  ms: number | null;
  rooms: number | null;
  error: string | null;
  version: string | null;
  maxPeople: number;
  recording: boolean;
  recordingsRunning: number;
  transcription: CallTranscription;
  transcriptionServices: { local: boolean; external: boolean };
};
export async function mediaServerHealth(stored: CallTranscription | null, now = Date.now()): Promise<MediaServerHealth> {
  const config = mediaServerConfig();
  const running = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM call_recordings WHERE status IN ('recording','stopping','processing')"))?.n || 0);
  const base = { maxPeople: callMaxPeople(), recordingsRunning: running, transcription: effectiveTranscription(stored), transcriptionServices: transcriptionOptions() };
  if (!config) return { configured: false, host: null, reachable: null, ms: null, rooms: null, error: null, version: null, recording: false, ...base };
  const p = await ping(now);
  return { configured: true, host: new URL(config.url).host, reachable: p.ok, ms: p.ms, rooms: p.rooms, error: p.error, version: await version(), recording: !!config.egress, ...base };
}
