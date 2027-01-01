// Voice notes and meeting recordings: speech to text with Whisper running as
// a separate service next to Flowplan (e.g. faster-whisper-server, speaches
// or a whisper.cpp server with an OpenAI-compatible API in the same Docker
// network). Recordings go only to that address – to a cloud only when
// WHISPER_URL names a cloud service (OpenAI, Mistral; see below).
//
// WHISPER_URL points at an OpenAI-compatible server
// (POST /v1/audio/transcriptions); WHISPER_MODEL, WHISPER_LANGUAGE and
// WHISPER_API_KEY are optional. The language sent is WHISPER_LANGUAGE when
// set, else a workspace's only meeting language, else "de" for
// meetings (transcribeLanguage); calls and clips let the service detect it.
//
// The answer is asked for as "verbose_json" (WHISPER_RESPONSE_FORMAT to
// change it): text plus segments with start and end times. Speakers are only
// shown when the backend itself separates them (diarization) and returns a
// `speaker` per segment – WHISPER_DIARIZE=on asks for it with `diarize=true`
// on servers that support it. Flowplan never guesses speakers. Servers that
// do not know the format get a second request with plain "json".
//
// Long recordings (up to two hours) arrive in chunks (POST
// /api/transcribe/chunk), are put together on the server and sent to the
// service as one file; WHISPER_MAX_MB limits the size (default 200).
//
// The request may take a minute per megabyte (at least three minutes, at
// most two hours; WHISPER_TIMEOUT_SECONDS sets it). WHISPER_PROMPT (and a
// workspace's meeting glossary) go along as `prompt`: names and acronyms
// the recogniser should spell right. WHISPER_VAD=on asks faster-whisper
// servers (speaches) to skip silence first (`vad_filter=true`).
//
// Since #817 (0.13.0):
// - Cloud services: recordings then leave the server. Mistral
//   (WHISPER_PROVIDER=mistral, or WHISPER_URL https://api.mistral.ai) gets
//   segment timestamps, `diarize` and the vocabulary as `context_bias`
//   (whisperFields); OpenAI (https://api.openai.com) is OpenAI-compatible.
// - WHISPER_UPLOAD_MAX_MB (OpenAI: 25): larger recordings go in parts
//   (lib/audio-split.ts: WebM, Ogg and WAV; other formats are refused), one
//   after the other, their segments joined with shifted times.
// - WHISPER_CONCURRENCY (default 2, 0 = no limit): requests to the service
//   at a time across every instance; the others wait (withTranscriptionSlot).
// - Minutes per person and month (lib/transcription-quota.ts): reserved by
//   the audio's length before, settled after, released on failure, when the
//   caller names the person (`user`).
import { staging } from "./staging";
import { takeSlot } from "./ai/concurrency";
import { audioBytes, audioLengthBound, AudioSplitError, plausibleAudioDuration, splitAudio, type AudioPart } from "./audio-split";
import { assertMinutesLeft, assertRecordingLength, releaseTranscription, reserveTranscription, settleTranscription, type QuotaUser, type TranscriptionReservation } from "./transcription-quota";
import { releaseStaged, reserveStaged, sweepStaged } from "./staging-quota";
import { randomUUID } from "node:crypto";
import { Agent as HttpAgent, request as httpRequest } from "node:http";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import { Readable } from "node:stream";
import { HttpError } from "./auth";
import type { Identity } from "./types";

// Chunks of a long recording.
export const TRANSCRIBE_CHUNK_BYTES = 5 * 1024 * 1024;
export const TRANSCRIBE_MAX_SECONDS = 2 * 60 * 60;
export const transcribeMaxBytes = () => Math.max(1, Number(process.env.WHISPER_MAX_MB) || 200) * 1024 * 1024;
const MAX_TEXT = 400_000;
const MAX_SEGMENTS = 20_000;

export type TranscriptSegment = {
  start: number;
  end: number;
  text: string;
  speaker?: string;
  // What the service says about it (verbose_json), for the hallucination
  // filter (lib/meeting-core.ts markHallucinations).
  noSpeechProb?: number;
  avgLogprob?: number;
  compressionRatio?: number;
  // A silence phrase or a repetition the recogniser made up.
  hallucination?: boolean;
};
export type Transcript = {
  text: string;
  // Empty when the service only returns text.
  segments: TranscriptSegment[];
  duration?: number;
  // The service separated speakers (diarization).
  speakers: boolean;
};

export function transcriptionEnabled() {
  return !!process.env.WHISPER_URL?.trim();
}

const on = (value: string | undefined) => /^(1|on|true|yes)$/i.test(value?.trim() || "");
const seconds = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

// The service's answer as text and segments (verbose_json, diarized_json or
// json of OpenAI-compatible servers; Mistral's answer with `speaker_id` and
// the audio's length in `usage.prompt_audio_seconds`).
export function parseTranscription(data: unknown): Transcript {
  const body = (data && typeof data === "object" ? data : {}) as { text?: unknown; segments?: unknown; duration?: unknown; usage?: { prompt_audio_seconds?: unknown } };
  const segments: TranscriptSegment[] = [];
  if (Array.isArray(body.segments))
    for (const raw of body.segments.slice(0, MAX_SEGMENTS)) {
      if (!raw || typeof raw !== "object") continue;
      const s = raw as { start?: unknown; end?: unknown; text?: unknown; speaker?: unknown; speaker_id?: unknown; no_speech_prob?: unknown; avg_logprob?: unknown; compression_ratio?: unknown };
      const text = typeof s.text === "string" ? s.text.replace(/\s+/g, " ").trim() : "";
      const start = seconds(s.start);
      if (!text || start === null || start > TRANSCRIBE_MAX_SECONDS) continue;
      const who = s.speaker ?? s.speaker_id;
      const speaker = typeof who === "string" || typeof who === "number" ? String(who).trim().slice(0, 60) : "";
      const metric = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
      const noSpeechProb = metric(s.no_speech_prob),
        avgLogprob = metric(s.avg_logprob),
        compressionRatio = metric(s.compression_ratio);
      segments.push({
        start,
        end: seconds(s.end) ?? start,
        text: text.slice(0, 5000),
        ...(speaker ? { speaker } : {}),
        ...(noSpeechProb !== undefined ? { noSpeechProb } : {}),
        ...(avgLogprob !== undefined ? { avgLogprob } : {}),
        ...(compressionRatio !== undefined ? { compressionRatio } : {}),
      });
    }
  const text = (typeof body.text === "string" ? body.text.trim() : segments.map((s) => s.text).join(" ")).slice(0, MAX_TEXT);
  const duration = seconds(body.duration) ?? seconds(body.usage?.prompt_audio_seconds);
  return { text, segments, ...(duration !== null ? { duration } : {}), speakers: segments.some((s) => s.speaker) };
}

// How long the service may take for a file of `bytes`: a minute per
// megabyte (whisper.cpp large-v3-turbo on an M2 needed 383 s for 8.4 MB,
// on a CPU it is slower), at least three minutes, at most two hours –
// WHISPER_TIMEOUT_SECONDS sets it for every file. Whole milliseconds.
export function transcribeTimeoutMs(bytes: number) {
  const fixed = Math.floor(Number(process.env.WHISPER_TIMEOUT_SECONDS));
  if (Number.isFinite(fixed) && fixed > 0) return Math.min(fixed, 24 * 60 * 60) * 1000;
  return Math.ceil(Math.min(2 * 60 * 60_000, Math.max(180_000, (bytes / 1_000_000) * 60_000)));
}

// The vocabulary hint (OpenAI-compatible `prompt`): WHISPER_PROMPT of the
// instance and the workspace's glossary (names, acronyms). Whisper reads
// at most 224 tokens of it; ~2.5 characters per token for German and
// French leaves about 550 characters, cut after the last whole term.
export const WHISPER_PROMPT_CHARS = 550;
export function whisperPrompt(glossary = "") {
  const terms = [process.env.WHISPER_PROMPT || "", glossary]
    .join("\n")
    .split(/[\n,;]+/)
    .map((t) => t.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const seen = new Set<string>();
  let out = "";
  for (const term of terms) {
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const next = out ? `${out}, ${term}` : term;
    if (next.length > WHISPER_PROMPT_CHARS) {
      // A single term longer than the limit: its start.
      if (!out) out = term.slice(0, WHISPER_PROMPT_CHARS).replace(/\s+\S*$/, "");
      break;
    }
    out = next;
  }
  return out;
}

// A failed transcription: `message` for the person (German source text),
// `detail` for administrators (what actually went wrong: timeout, refused
// connection, the service's answer) – never the API key.
// `host`: the transcription service failed (502/504 with its address) –
// a failing third-party service for the monitoring (#514).
export class TranscribeError extends HttpError {
  constructor(
    status: number,
    message: string,
    public detail: string,
    host?: URL,
  ) {
    super(status, message, host ? { service: "transcription", host } : undefined);
  }
}
const UNREACHABLE = "Der Transkriptionsdienst ist nicht erreichbar.";
const TOO_SLOW = "Der Transkriptionsdienst hat nicht rechtzeitig geantwortet.";
const MAX_RESPONSE = 50 * 1024 * 1024;

type WhisperAnswer = { status: number; body: string };
// Live captions (#1316) keep their connections to the local service open
// between chunks instead of a new TCP connection each.
const keepAlive = { http: new HttpAgent({ keepAlive: true, maxSockets: 16 }), https: new HttpsAgent({ keepAlive: true, maxSockets: 16 }) };
// One multipart request with node:http(s): its own timer covers the whole
// request – fetch (undici) would end any answer whose headers take longer
// than five minutes (headersTimeout), and Whisper sends them only at the end.
// `reuse`: over a kept-alive connection – one the service closed in the
// meantime is retried once on a fresh one.
async function post(url: URL, fields: [string, string][], audio: Blob, name: string, timeoutMs: number, apiKey = process.env.WHISPER_API_KEY, reuse = false, signal?: AbortSignal): Promise<WhisperAnswer> {
  if (!reuse) return await postOnce(url, fields, audio, name, timeoutMs, apiKey, false, signal);
  try {
    return await postOnce(url, fields, audio, name, timeoutMs, apiKey, true);
  } catch (error) {
    if ((error as { reused?: boolean }).reused && (error as { code?: string }).code === "ECONNRESET") return await postOnce(url, fields, audio, name, timeoutMs, apiKey, false);
    throw error;
  }
}
function postOnce(url: URL, fields: [string, string][], audio: Blob, name: string, timeoutMs: number, apiKey: string | undefined, reuse: boolean, signal?: AbortSignal): Promise<WhisperAnswer> {
  const boundary = `----flowplan${randomUUID().replace(/-/g, "")}`;
  const quote = (value: string) => value.replace(/["\r\n\\]/g, "_");
  const head = fields.map(([key, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${quote(key)}"\r\n\r\n${value}\r\n`).join("");
  const body = new Blob([
    head,
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${quote(name)}"\r\nContent-Type: ${quote(audio.type || "application/octet-stream")}\r\n\r\n`,
    audio,
    `\r\n--${boundary}--\r\n`,
  ]);
  return new Promise<WhisperAnswer>((resolvePost, reject) => {
    let done = false;
    const finish = (error: Error | null, answer?: WhisperAnswer) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      if (error) reject(error);
      else resolvePost(answer!);
    };
    const stop = () => req.destroy(new Error("cancelled"));
    const send = url.protocol === "https:" ? httpsRequest : httpRequest;
    const req = send(
      url,
      {
        method: "POST",
        headers: {
          "content-type": `multipart/form-data; boundary=${boundary}`,
          "content-length": String(body.size),
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        },
        agent: reuse ? (url.protocol === "https:" ? keepAlive.https : keepAlive.http) : false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_RESPONSE) return req.destroy(Object.assign(new Error("answer larger than 50 MB"), { code: "TOO_LARGE" }));
          chunks.push(chunk);
        });
        res.on("end", () => finish(null, { status: res.statusCode || 0, body: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", (error) => finish(error));
      },
    );
    const timer = setTimeout(() => req.destroy(Object.assign(new Error(`no answer within ${Math.round(timeoutMs / 1000)} s`), { code: "TIMEOUT" })), timeoutMs);
    req.on("error", (error) => finish(Object.assign(error, { reused: req.reusedSocket })));
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop);
    Readable.fromWeb(body.stream() as never)
      .on("error", (error) => req.destroy(error))
      .pipe(req);
  });
}

// The language the service is told: WHISPER_LANGUAGE of the instance goes
// first (the admin's choice is never overridden), then the caller's hint
// (a workspace with exactly one meeting language, #778 – a two-letter
// Whisper code), else German as before.
export function transcribeLanguage(hint?: string) {
  const fixed = process.env.WHISPER_LANGUAGE?.trim();
  if (fixed) return fixed;
  return hint && /^[a-z]{2}$/.test(hint) ? hint : "de";
}
// The form field for it. `detect` (calls, clips, captions: #1632): nobody
// chose a language, so none is sent and the service detects the spoken one
// instead of writing German.
const languageField = (hint?: string, detect = false): [string, string][] =>
  detect && !hint && !process.env.WHISPER_LANGUAGE?.trim() ? [] : [["language", transcribeLanguage(hint)]];
// Which kind of service WHISPER_URL is (#817): "openai" for every
// OpenAI-compatible server (speaches, faster-whisper-server, whisper.cpp,
// OpenAI itself), "mistral" for Mistral's API (WHISPER_PROVIDER=mistral, or
// automatically when WHISPER_URL's host is api.mistral.ai).
export type WhisperProvider = "openai" | "mistral";
export function whisperProvider(): WhisperProvider {
  const set = process.env.WHISPER_PROVIDER?.trim().toLowerCase();
  if (set === "mistral") return "mistral";
  if (set === "openai") return "openai";
  try {
    if (new URL(process.env.WHISPER_URL?.trim() || "").hostname === "api.mistral.ai") return "mistral";
  } catch {}
  return "openai";
}
// Mistral reads at most 100 terms as `context_bias`.
export const MISTRAL_CONTEXT_TERMS = 100;
export function contextBias(glossary = "") {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [process.env.WHISPER_PROMPT || "", glossary].join("\n").split(/[\n,;]+/)) {
    const term = raw.replace(/\s+/g, " ").trim().slice(0, 100);
    if (!term || seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    out.push(term);
    if (out.length >= MISTRAL_CONTEXT_TERMS) break;
  }
  return out;
}

// The form fields of one request. OpenAI-compatible: `response_format`
// (verbose_json, else json), `language`, `prompt`. Mistral: segment
// timestamps through `timestamp_granularities` instead of a format, the
// vocabulary as `context_bias` (one field per term), no `language` – Mistral
// does not combine a fixed language with timestamps, it detects it.
export function whisperFields(
  provider: WhisperProvider,
  format: string,
  options: { prompt?: string; language?: string; detect?: boolean; glossary?: string; bias?: boolean },
): [string, string][] {
  const diarize = on(process.env.WHISPER_DIARIZE);
  if (provider === "mistral") {
    const fields: [string, string][] = [
      ["model", process.env.WHISPER_MODEL?.trim() || "voxtral-mini-latest"],
      ["timestamp_granularities", "segment"],
    ];
    if (diarize) fields.push(["diarize", "true"]);
    if (options.bias !== false) for (const term of contextBias(options.glossary ?? "")) fields.push(["context_bias", term]);
    return fields;
  }
  const fields: [string, string][] = [
    ["model", process.env.WHISPER_MODEL?.trim() || "Systran/faster-whisper-small"],
    ...languageField(options.language, options.detect),
    ["response_format", format],
  ];
  if (format !== "json" && format !== "text") fields.push(["timestamp_granularities[]", "segment"]);
  if (format !== "json" && diarize) fields.push(["diarize", "true"]);
  const prompt = (options.prompt ?? whisperPrompt()).trim();
  if (prompt) fields.push(["prompt", prompt]);
  // faster-whisper / speaches: skip silence first (fewer made-up lines).
  if (on(process.env.WHISPER_VAD)) fields.push(["vad_filter", "true"]);
  return fields;
}

// ---- The instance-wide queue ----

// At most WHISPER_CONCURRENCY requests to the service at a time across
// every process and instance (default 2; 0 = no limit), through the shared
// slots of lib/ai/concurrency.ts (Redis in cluster mode, the supervisor
// with several processes, else in memory). The others wait, at most
// WHISPER_QUEUE_SECONDS (default 30 minutes), then 503.
export function whisperConcurrency() {
  const raw = process.env.WHISPER_CONCURRENCY?.trim();
  if (!raw) return 2;
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 1000) : 2;
}
const queueWaitMs = () => {
  const n = Number(process.env.WHISPER_QUEUE_SECONDS);
  return (Number.isFinite(n) && n > 0 ? Math.min(n, 6 * 60 * 60) : 30 * 60) * 1000;
};
export const TRANSCRIBE_BUSY = "Der Transkriptionsdienst ist gerade ausgelastet. Bitte versuche es später noch einmal.";
// Nobody waits for the words any more: the work ends where it is.
const unlessStopped = (signal?: AbortSignal) => {
  if (signal?.aborted) throw signal.reason instanceof HttpError ? signal.reason : new HttpError(499, "Abgebrochen.");
};
export async function withTranscriptionSlot<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  unlessStopped(signal);
  const max = whisperConcurrency();
  if (!max) return await work();
  const until = Date.now() + queueWaitMs();
  let wait = 250;
  let release: (() => void) | null = null;
  while (!(release = await takeSlot("transcription-running", max))) {
    if (Date.now() >= until) throw new HttpError(503, TRANSCRIBE_BUSY);
    await new Promise((r) => setTimeout(r, Math.min(wait, Math.max(0, until - Date.now()))));
    unlessStopped(signal);
    wait = Math.min(2000, wait * 2);
  }
  try {
    return await work();
  } finally {
    release();
  }
}

// ---- Parts for services with an upload limit ----

// WHISPER_UPLOAD_MAX_MB: the largest file the service takes (OpenAI: 25);
// larger recordings are split (lib/audio-split.ts). Unset or 0: no limit.
export function whisperUploadMaxBytes() {
  const n = Number(process.env.WHISPER_UPLOAD_MAX_MB);
  // A little below the limit: the multipart form around the file counts too.
  return Number.isFinite(n) && n > 0 ? Math.floor(n * 1024 * 1024) - 64 * 1024 : 0;
}
export const CANNOT_SPLIT = "Die Aufnahme ist zu groß für den Transkriptionsdienst und lässt sich in diesem Format nicht aufteilen.";

// Joins the transcripts of parts that start at `starts` (seconds).
export function joinTranscripts(parts: { transcript: Transcript; start: number }[]): Transcript {
  if (parts.length === 1 && parts[0].start === 0) return parts[0].transcript;
  const segments: TranscriptSegment[] = [];
  const texts: string[] = [];
  let end = 0;
  for (const { transcript, start } of parts) {
    for (const s of transcript.segments) if (segments.length < MAX_SEGMENTS) segments.push({ ...s, start: s.start + start, end: Math.max(s.end, s.start) + start });
    if (transcript.text) texts.push(transcript.text);
    end = Math.max(end, start + (transcript.duration ?? transcript.segments.at(-1)?.end ?? 0));
  }
  return { text: texts.join(" ").slice(0, MAX_TEXT), segments, ...(end ? { duration: end } : {}), speakers: segments.some((s) => s.speaker) };
}

export type TranscribeOptions = {
  // The vocabulary as one text (OpenAI-compatible `prompt`).
  prompt?: string;
  // The glossary as terms (Mistral's `context_bias`); WHISPER_PROMPT joins it.
  glossary?: string;
  language?: string;
  // Without a language: let the service detect it (else German, transcribeLanguage).
  detect?: boolean;
  // Whose minutes it counts against (lib/transcription-quota.ts); none: not counted.
  user?: QuotaUser;
  // How long the browser says the recording is (when the container does not
  // tell): only what is booked when the service does not say how long it
  // was – never what is reserved or checked before (#817).
  durationHint?: number;
  // Seconds at the start of this audio that were already counted (the
  // overlap of a meeting's live windows).
  chargedUntil?: number;
  // Ends the waiting and the request to the service.
  signal?: AbortSignal;
  // Check the person's longest recording (default: yes).
  checkLength?: boolean;
  // Before each part of a recording that is sent in parts
  // (WHISPER_UPLOAD_MAX_MB): how many are done.
  onPart?: (done: number, total: number) => Promise<void>;
  // Another OpenAI-compatible service than WHISPER_URL (call recordings,
  // #954, lib/calls/transcription.ts): its address, key and model. Only
  // the audio, the model, the language and the response format go there –
  // no vocabulary (it may hold names).
  endpoint?: { url: string; apiKey?: string; model?: string; uploadMaxBytes?: number };
  // Live captions (#1316, lib/calls/captions.ts): the caller holds a slot of
  // the captions' own lane (lib/calls/caption-lane.ts) instead of the
  // instance-wide queue; plain "json" (no segments needed), `vad_filter`
  // (faster-whisper skips silence), a kept-alive connection.
  lane?: "caption";
};

const CAPTION_TIMEOUT_MS = 30_000;
// One file to the service (one part): the request, the fallback to plain
// JSON for old servers, the errors.
async function transcribeOne(url: URL, provider: WhisperProvider, audio: Blob, name: string, options: TranscribeOptions): Promise<Transcript> {
  const caption = options.lane === "caption";
  const preferred = provider === "mistral" || caption ? "json" : process.env.WHISPER_RESPONSE_FORMAT?.trim() || "verbose_json";
  // A caption that takes longer is of no use any more: its slot is freed.
  const timeout = caption ? CAPTION_TIMEOUT_MS : transcribeTimeoutMs(audio.size);
  const endpoint = options.endpoint;
  const fieldsFor = (format: string, bias: boolean): [string, string][] => {
    if (!endpoint) return whisperFields(provider, format, { ...options, bias });
    // Nothing but the audio's own settings: no prompt, no diarization flags of the instance.
    const fields: [string, string][] = [
      ["model", endpoint.model || "whisper-1"],
      ...languageField(options.language, options.detect),
      ["response_format", format],
    ];
    if (format !== "json" && format !== "text") fields.push(["timestamp_granularities[]", "segment"]);
    if (caption) fields.push(["vad_filter", "true"]);
    return fields;
  };
  const request = (format: string, bias = true) => post(url, fieldsFor(format, bias), audio, name, timeout, endpoint ? endpoint.apiKey : process.env.WHISPER_API_KEY, caption, options.signal);
  const queue = caption ? <R>(work: () => Promise<R>) => work() : <R>(work: () => Promise<R>) => withTranscriptionSlot(work, options.signal);
  let response: WhisperAnswer;
  try {
    response = await queue(async () => {
      let answer = await request(preferred);
      // Servers that only know plain JSON refuse the format: once more without.
      if (provider === "openai" && preferred !== "json" && [400, 415, 422].includes(answer.status)) answer = await request("json");
      // Mistral refusing the vocabulary (format or count): once more without it.
      if (provider === "mistral" && [400, 422].includes(answer.status) && contextBias(options.glossary ?? "").length) answer = await request("json", false);
      return answer;
    });
  } catch (error) {
    unlessStopped(options.signal);
    if (error instanceof HttpError) throw error;
    const e = error as Error & { code?: string; cause?: { code?: string } };
    const code = e.code || e.cause?.code || "";
    const detail = `${code ? `${code}: ` : ""}${e.message || "unknown error"} (${(audio.size / 1_000_000).toFixed(1)} MB, limit ${Math.round(timeout / 1000)} s)`;
    console.error("Transkription fehlgeschlagen:", detail);
    throw new TranscribeError(code === "TIMEOUT" ? 504 : 502, code === "TIMEOUT" ? TOO_SLOW : UNREACHABLE, detail.slice(0, 500), url);
  }
  if (response.status < 200 || response.status >= 300) {
    const detail = `HTTP ${response.status}: ${response.body.replace(/\s+/g, " ").trim().slice(0, 300)}`;
    console.error("Transkription fehlgeschlagen:", detail);
    throw new TranscribeError(502, `Transkription fehlgeschlagen (${response.status}).`, detail, url);
  }
  let data: unknown = {};
  try {
    data = JSON.parse(response.body);
  } catch {}
  return parseTranscription(data);
}

export async function transcribe(audio: Blob, name = "sprachnotiz.webm", options: TranscribeOptions = {}): Promise<Transcript> {
  const base = (options.endpoint ? options.endpoint.url : process.env.WHISPER_URL)?.trim().replace(/\/$/, "");
  if (!base) throw new HttpError(501, "Transkription ist auf diesem Server nicht eingerichtet.");
  if (audio.size > transcribeMaxBytes()) throw new HttpError(413, "Die Aufnahme ist zu lang.");
  let url: URL;
  try {
    url = new URL(`${base}/v1/audio/transcriptions`);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("not http");
  } catch {
    throw new TranscribeError(502, UNREACHABLE, "WHISPER_URL is not an http(s) address");
  }
  const provider = options.endpoint ? "openai" : whisperProvider();
  const bytes = await audioBytes(audio);
  // The length from the file's header – when its bytes fit it
  // (lib/audio-split.ts plausibleAudioDuration).
  const known = plausibleAudioDuration(bytes, audio.type);
  // Parts under the service's upload limit (before anything is reserved).
  const limit = options.endpoint ? (options.endpoint.uploadMaxBytes ?? 0) : whisperUploadMaxBytes();
  let parts: AudioPart[];
  try {
    parts = limit ? splitAudio(bytes, audio.type, limit) : [{ blob: audio, start: 0 }];
  } catch (error) {
    if (!(error instanceof AudioSplitError)) throw error;
    throw new HttpError(413, CANNOT_SPLIT);
  }
  // The person's minutes: reserved by the audio's length before the
  // request, settled with the real length after it, released on failure.
  // A length the file does not tell is not taken from the request either
  // (the browser's `seconds` is whatever the client sends): the most the
  // bytes can hold is reserved and checked against the longest recording –
  // a person with a limit cannot send more audio than is left of it.
  const charged = Math.max(0, options.chargedUntil ?? 0);
  const bound = audioLengthBound(bytes.length, TRANSCRIBE_MAX_SECONDS);
  const estimate = known ?? bound;
  let reservation: TranscriptionReservation | null = null;
  if (options.user) {
    if (options.checkLength !== false) await assertRecordingLength(options.user, estimate, known === null);
    reservation = await reserveTranscription(options.user, Math.max(0, estimate - charged), parts.reduce((sum, p) => sum + transcribeTimeoutMs(p.blob.size), 0) + 10 * 60_000, Date.now(), known === null);
  }
  try {
    const done: { transcript: Transcript; start: number }[] = [];
    for (const [i, part] of parts.entries()) {
      // Saying how far it is does not stop it.
      await options.onPart?.(i, parts.length).catch(() => {});
      const partName = parts.length > 1 ? name.replace(/(\.\w+)?$/, (ext) => `-${i + 1}${ext || ""}`) : name;
      done.push({ transcript: await transcribeOne(url, provider, part.blob, partName, options), start: part.start });
    }
    const result = joinTranscripts(done);
    if (reservation) {
      // The service's length; without it the browser's (at most the
      // reserved bound) for a file that does not tell.
      const hint = options.durationHint && options.durationHint > 0 ? Math.min(options.durationHint, bound) : null;
      const heard = result.duration ?? known ?? result.segments.at(-1)?.end ?? hint ?? estimate;
      await settleTranscription(reservation, Math.max(0, heard - charged));
    }
    return result;
  } catch (error) {
    if (reservation) await releaseTranscription(reservation).catch(() => {});
    throw error;
  }
}

// ---- Long recordings in chunks ----

// The chunks wait in lib/staging.ts (the data folder, or the bucket in
// cluster mode, so each chunk may reach another instance): one folder per
// upload with "meta" (who, for which page) and the chunks by index.
type UploadMeta = { userId: string; pageId: string; at: number };
const parts = () => staging("transcribe");
const UPLOAD_TTL = 3 * 60 * 60_000;
const UPLOAD_ID = /^[A-Za-z0-9_-]{1,100}$/;
const runtime = globalThis as typeof globalThis & { flowplanTranscribeSweep?: number };

async function readUploadMeta(uploadId: string): Promise<UploadMeta | null> {
  try {
    const meta = JSON.parse(String((await parts().get(`${uploadId}/meta`)) ?? ""));
    return meta && typeof meta.userId === "string" && typeof meta.pageId === "string" ? meta : null;
  } catch {
    return null;
  }
}
// The chunks that arrived, by index, with their sizes.
async function uploadedParts(uploadId: string) {
  const list = new Map<number, number>();
  for (const o of await parts().list(uploadId)) if (/^\d+$/.test(o.name)) list.set(Number(o.name), o.size);
  return list;
}

// Unfinished uploads are removed after three hours (looked at no more
// than once a minute).
async function sweep(now = Date.now()) {
  if (runtime.flowplanTranscribeSweep && now - runtime.flowplanTranscribeSweep < 60_000) return;
  runtime.flowplanTranscribeSweep = now;
  for (const folder of await parts().folders("").catch(() => []))
    if (now - folder.at > UPLOAD_TTL) {
      await parts().remove(folder.name);
      await releaseStaged("transcribe", folder.name);
    }
  await sweepStaged("transcribe", now - UPLOAD_TTL);
}

// One chunk of a recording, in order of `index` (0, 1, …). The upload id
// is chosen by the browser and belongs to the person who sent the first chunk.
export async function storeTranscribeChunk(user: Identity, input: { uploadId: string; pageId: string; index: number }, bytes: Uint8Array) {
  await sweep();
  if (!Number.isInteger(input.index) || input.index < 0 || input.index > 999 || !UPLOAD_ID.test(input.uploadId)) throw new HttpError(400, "Ungültige Eingabe.");
  if (!bytes.length || bytes.length > TRANSCRIBE_CHUNK_BYTES) throw new HttpError(413, "Anfrage zu groß.");
  let meta = await readUploadMeta(input.uploadId);
  if (meta && (meta.userId !== user.id || meta.pageId !== input.pageId)) throw new HttpError(403, "Keine Berechtigung.");
  // Open uploads per person and the size of this one, checked and recorded
  // in one step per person (parallel chunks and other instances take
  // turns, #495). Staged chunks also count against the room of the
  // person's notebook and meeting recordings (lib/staging-quota.ts).
  const fresh = !meta;
  // Minutes used up this month (#817): refused before the upload.
  if (fresh) await assertMinutesLeft(user);
  await reserveStaged(user, {
    kind: "transcribe",
    upload: input.uploadId,
    part: String(input.index),
    bytes: bytes.length,
    maxOpen: 3,
    staleAfter: UPLOAD_TTL,
    uploadMax: transcribeMaxBytes(),
  });
  try {
    if (!meta) {
      meta = { userId: user.id, pageId: input.pageId, at: Date.now() };
      await parts().put(`${input.uploadId}/meta`, Buffer.from(JSON.stringify(meta)));
    }
    await parts().put(`${input.uploadId}/${input.index}`, bytes);
  } catch (error) {
    // A new upload that could not be written is not left open.
    if (fresh) {
      await parts().remove(input.uploadId);
      await releaseStaged("transcribe", input.uploadId);
    }
    throw error;
  }
  const have = await uploadedParts(input.uploadId);
  const total = [...have.values()].reduce((sum, n) => sum + n, 0);
  return { ok: true, received: have.size, bytes: total };
}

// Given up before its words came: the chunks go now, and no longer count as
// one of the person's open uploads.
export async function discardTranscribeUpload(user: Identity, uploadId: string) {
  if ((await readUploadMeta(uploadId))?.userId !== user.id) return false;
  await parts().remove(uploadId);
  await releaseStaged("transcribe", uploadId);
  return true;
}

// Puts the chunks together and transcribes the whole recording; the chunks
// are removed in any case.
export async function finishTranscribeUpload(user: Identity, input: { uploadId: string; pageId: string; parts: number; name: string; type: string; seconds?: number }, signal?: AbortSignal) {
  const meta = UPLOAD_ID.test(input.uploadId) ? await readUploadMeta(input.uploadId) : null;
  if (!meta || meta.userId !== user.id || meta.pageId !== input.pageId) throw new HttpError(404, "Aufnahme nicht gefunden.");
  try {
    const have = await uploadedParts(input.uploadId);
    if (input.parts < 1 || input.parts !== have.size || ![...Array(input.parts).keys()].every((i) => have.has(i)))
      throw new HttpError(400, "Die Aufnahme ist unvollständig.");
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < input.parts; i++) {
      const chunk = await parts().get(`${input.uploadId}/${i}`);
      if (!chunk) throw new HttpError(400, "Die Aufnahme ist unvollständig.");
      chunks.push(new Uint8Array(chunk));
    }
    const audio = new Blob(chunks as BlobPart[], { type: input.type });
    return await transcribe(audio, input.name, { user, durationHint: input.seconds, signal });
  } finally {
    await parts().remove(input.uploadId);
    await releaseStaged("transcribe", input.uploadId);
  }
}
