// Speech recognition for call recordings (#954): administrators choose
// (Settings → Instance → Name & version → Calls, instance setting `callTranscription`):
//
//   "local"     a Whisper service on the own server – nothing leaves it:
//               CALLS_WHISPER_URL (the Compose profile `calls` brings
//               faster-whisper as service `whisper`, model "small" by
//               default: http://whisper:8000), else the instance's
//               WHISPER_URL when it needs no API key (a key means a cloud).
//   "external"  an OpenAI-compatible transcription service
//               (POST /v1/audio/transcriptions): CALLS_TRANSCRIBE_URL
//               (https only), CALLS_TRANSCRIBE_API_KEY (a secret, environment
//               only), CALLS_TRANSCRIBE_MODEL (default whisper-1),
//               CALLS_TRANSCRIBE_UPLOAD_MAX_MB (default 25: larger audio
//               goes in parts). Only the audio leaves the server – with the
//               model, the language and the format, never names, the call's
//               title or a vocabulary (lib/transcribe.ts `endpoint`).
//   "off"       no transcripts.
// Unset: "local" when a local service is there, else "off".
//
// A transcript is made only where the workspace has the AI switched on
// (the feature module "ai"); its summary goes through the instance's AI
// provider with the rights of the person who started the recording
// (lib/ai/run.ts: the AI's own switches, access and quota apply).
type Env = Record<string, string | undefined>;
export const CALL_TRANSCRIPTION = ["off", "local", "external"] as const;
export type CallTranscription = (typeof CALL_TRANSCRIPTION)[number];
// faster-whisper "small" (the Compose service's default model).
export const LOCAL_MODEL = "Systran/faster-whisper-small";
export type Transcriber = { kind: "local" | "external"; url: string; apiKey?: string; model?: string; uploadMaxBytes: number };

const http = (v: string | undefined, httpsOnly: boolean) => {
  const raw = (v || "").trim().replace(/\/+$/, "");
  try {
    const u = new URL(raw);
    if (u.username || u.password) return null;
    if (u.protocol === "https:" || (!httpsOnly && u.protocol === "http:")) return raw;
  } catch {}
  return null;
};
export function localTranscriber(env: Env = process.env): Transcriber | null {
  const own = http(env.CALLS_WHISPER_URL, false);
  if (own) return { kind: "local", url: own, model: env.CALLS_WHISPER_MODEL?.trim() || LOCAL_MODEL, uploadMaxBytes: 0 };
  const instance = http(env.WHISPER_URL, false);
  const cloud = instance && (env.WHISPER_API_KEY?.trim() || env.WHISPER_PROVIDER?.trim().toLowerCase() === "mistral" || /^(api\.openai\.com|api\.mistral\.ai)$/.test(new URL(instance).hostname));
  if (instance && !cloud) return { kind: "local", url: instance, model: env.WHISPER_MODEL?.trim() || LOCAL_MODEL, uploadMaxBytes: 0 };
  return null;
}
export function externalTranscriber(env: Env = process.env): Transcriber | null {
  const url = http(env.CALLS_TRANSCRIBE_URL, true);
  if (!url) return null;
  const mb = Number(env.CALLS_TRANSCRIBE_UPLOAD_MAX_MB);
  const max = Number.isFinite(mb) && mb > 0 ? mb : 25;
  return { kind: "external", url, apiKey: env.CALLS_TRANSCRIBE_API_KEY?.trim() || undefined, model: env.CALLS_TRANSCRIBE_MODEL?.trim() || "whisper-1", uploadMaxBytes: Math.floor(max * 1024 * 1024) - 64 * 1024 };
}
// The choice in effect: the stored one, or the default.
export function effectiveTranscription(stored: CallTranscription | null | undefined, env: Env = process.env): CallTranscription {
  if (stored) return stored;
  return localTranscriber(env) ? "local" : "off";
}
// The service for the choice (null: none – off, or not configured).
export function callTranscriber(stored: CallTranscription | null | undefined, env: Env = process.env): Transcriber | null {
  const choice = effectiveTranscription(stored, env);
  if (choice === "local") return localTranscriber(env);
  if (choice === "external") return externalTranscriber(env);
  return null;
}
// What the administration shows: which services are there.
export const transcriptionOptions = (env: Env = process.env) => ({ local: !!localTranscriber(env), external: !!externalTranscriber(env) });
