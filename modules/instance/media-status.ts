// The media server in the instance's monitoring (#954, Administration →
// Überwachung): configured, reachable (LiveKit's API answers, with the
// rooms running there), its version, recordings and transcription. Numbers
// and states only. The check runs at most once a minute.
//
// LiveKit's server API does not tell its version; the browsers learn it
// when they connect (the join answer's server info) and report it
// (POST /api/calls/server-info) – kept here as "x.y.z" only.
import { z } from "zod";
import { eq, inArray, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { callRecordingsTable } from "@/modules/platform/db-schema/call-recordings";
import { instanceSettingsTable } from "@/modules/platform/db-schema/instance-settings";
import { mediaServerApi } from "./media-server-api";
import { callMaxPeople, mediaServerConfig } from "@/modules/instance/media-config";
import { effectiveTranscription, transcriptionOptions, type CallTranscription } from "@/modules/shared/call-transcription";

const PING_EVERY_MS = 60_000;
const KEY = "calls-media-version";
type Ping = { at: number; ok: boolean; ms: number; rooms: number | null; error: string | null };
const runtime: typeof globalThis & { flowplanMediaPing?: Ping; flowplanMediaVersion?: string | null } = globalThis;

export const VERSION = /^v?(\d{1,3}\.\d{1,3}\.\d{1,4})$/;
const versionText = z.string();
export async function noteMediaServerVersion(value: Parameters<typeof versionText.safeParse>[0]) {
  const text = versionText.safeParse(value);
  const m = text.success ? VERSION.exec(text.data.trim()) : null;
  if (!m || runtime.flowplanMediaVersion === m[1]) return false;
  runtime.flowplanMediaVersion = m[1];
  await orm
    .insert(instanceSettingsTable)
    .values({ key: KEY, value: JSON.stringify(m[1]) })
    .onConflictDoUpdate({ target: instanceSettingsTable.key, set: { value: sql`excluded.value` } });
  return true;
}
async function version() {
  if (runtime.flowplanMediaVersion !== undefined) return runtime.flowplanMediaVersion;
  try {
    const [row] = await orm.select({ value: instanceSettingsTable.value }).from(instanceSettingsTable).where(eq(instanceSettingsTable.key, KEY)).limit(1);
    const stored = versionText.safeParse(JSON.parse(row?.value || "null"));
    runtime.flowplanMediaVersion = stored.success && VERSION.test(stored.data) ? stored.data : null;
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
    const failure: { message?: unknown } | undefined = error == null ? undefined : Object(error);
    result = { at: now, ok: false, ms: Date.now() - started, rooms: null, error: String(failure?.message || error).slice(0, 200) };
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
  const [counted] = await orm
    .select({ n: sql<number>`count(*)` })
    .from(callRecordingsTable)
    .where(inArray(callRecordingsTable.status, ["recording", "stopping", "processing"]));
  const running = Number(counted?.n || 0);
  const base = { maxPeople: callMaxPeople(), recordingsRunning: running, transcription: effectiveTranscription(stored), transcriptionServices: transcriptionOptions() };
  if (!config) return { configured: false, host: null, reachable: null, ms: null, rooms: null, error: null, version: null, recording: false, ...base };
  const p = await ping(now);
  return { configured: true, host: new URL(config.url).host, reachable: p.ok, ms: p.ms, rooms: p.rooms, error: p.error, version: await version(), recording: !!config.egress, ...base };
}
