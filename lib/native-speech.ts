// Speech recognition on the device (#1481) through the native apps – one
// contract for all of them, version 1, in docs/specs/device-captions.md:
// Apple's recogniser in the iPhone, iPad and Mac apps, Android's on-device
// SpeechRecognizer, whisper.cpp in the desktop app. A shell that has it puts
// `speech` beside its other bridges (window.FlowplanApp.speech,
// window.FlowplanDesktop.speech), like the on-device AI (lib/ai/device.ts):
//
//   availability()                 whether it can, in which languages, what
//                                  is missing; never asks for a permission
//   download(language)             loads a language's model
//   start(request, onEvent)        listens; { partial | final | error }
//   audio(id, base64)              the page's microphone, when the shell
//                                  takes its sound from the page
//   stop(id) / cancel(id)          ends with / without the last result
//
// Used by live captions (components/calls/device-captions.ts), voice notes
// recorded in the page (components/voice-recorder.tsx) and the own
// microphone of meeting recordings (lib/meeting-recorder.ts). Without a
// bridge – every browser – nothing here does anything: the server's Whisper
// recognises, or nobody. Browser only, no server imports.
import type { TranscriptSegment } from "./transcribe";

export type SpeechReason = "unsupported-os" | "device-not-eligible" | "off" | "error";
export type SpeechLanguage = { tag: string; ready: boolean };
export type SpeechAvailability = {
  available: boolean;
  reason?: SpeechReason;
  permission: "granted" | "prompt" | "denied";
  // Where the sound comes from: "page" – this page feeds audio() – or
  // "app", the shell's own microphone.
  audio: "page" | "app";
  languages: SpeechLanguage[];
};
export type SpeechErrorCode = "unavailable" | "permission" | "language" | "download" | "busy" | "interrupted" | "error";
// `start`, `end`: milliseconds of sound since the start.
export type SpeechEvent = { type: "partial"; text: string } | { type: "final"; text: string; start?: number; end?: number } | { type: "error"; code: SpeechErrorCode };
export type SpeechRequest = { id: string; purpose: "captions" | "transcript"; language: string; sampleRate: number };
export type SpeechBridge = {
  version: 1;
  availability(): Promise<unknown>;
  start(request: SpeechRequest, onEvent: (event: unknown) => void): Promise<unknown>;
  stop(id: string): Promise<unknown>;
  cancel(id: string): void;
  audio?(id: string, base64: string): void;
  download?(language: string): Promise<unknown>;
  onChange?(callback: () => void): void;
};
export class SpeechError extends Error {
  constructor(public code: SpeechErrorCode) {
    super(code);
    this.name = "SpeechError";
  }
}
const CODES: SpeechErrorCode[] = ["unavailable", "permission", "language", "download", "busy", "interrupted", "error"];
const REASONS: SpeechReason[] = ["unsupported-os", "device-not-eligible", "off", "error"];
const codeOf = (value: unknown): SpeechErrorCode => {
  const code = value && typeof value === "object" ? (value as { code?: unknown }).code : undefined;
  return CODES.includes(code as SpeechErrorCode) ? (code as SpeechErrorCode) : "error";
};
export const SPEECH_SAMPLE_RATE = 16_000;

// ---- The bridge ----

type Host = { FlowplanApp?: { speech?: unknown } | null; FlowplanDesktop?: { speech?: unknown } | null };
const browserHost = (): Host | undefined => (typeof window === "undefined" ? undefined : (window as unknown as Host));
export function speechBridge(host: Host | undefined = browserHost()): SpeechBridge | null {
  for (const candidate of [host?.FlowplanApp?.speech, host?.FlowplanDesktop?.speech]) {
    const b = candidate as Partial<SpeechBridge> | null | undefined;
    if (b && b.version === 1 && [b.availability, b.start, b.stop, b.cancel].every((f) => typeof f === "function")) return b as SpeechBridge;
  }
  return null;
}
export function parseAvailability(raw: unknown, bridge: Pick<SpeechBridge, "audio"> = {}): SpeechAvailability {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const languages = (Array.isArray(r.languages) ? r.languages : [])
    .map((l) => l as { tag?: unknown; ready?: unknown } | null)
    .filter((l) => typeof l?.tag === "string" && /^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})*$/.test(l.tag))
    .slice(0, 200)
    .map((l) => ({ tag: String(l!.tag).replace(/_/g, "-"), ready: l!.ready === true }));
  const audio = r.audio === "page" ? "page" : "app";
  const available = r.available === true && languages.length > 0 && (audio === "app" || typeof bridge.audio === "function");
  return {
    available,
    ...(available ? {} : { reason: REASONS.includes(r.reason as SpeechReason) ? (r.reason as SpeechReason) : "error" }),
    permission: r.permission === "granted" || r.permission === "denied" ? r.permission : "prompt",
    audio,
    languages,
  };
}

// ---- Languages ----

// "zh-Hant", "zh-TW" and "zh-HK" are one script, "zh" and "zh-CN" the other.
const base = (tag: string) => {
  const [language, ...rest] = tag.toLowerCase().split("-");
  return language === "zh" ? (rest.some((p) => ["hant", "tw", "hk", "mo"].includes(p)) ? "zh-hant" : "zh-hans") : language;
};
// The language to recognise: the one chosen on this device, else the
// interface's – in the region the browser prefers, else one that is loaded.
export function speechLanguage(languages: SpeechLanguage[], chosen: string | null, locale: string, preferred: readonly string[] = []): SpeechLanguage | null {
  for (const want of [chosen, locale]) {
    if (!want) continue;
    const same = languages.filter((l) => base(l.tag) === base(want));
    if (!same.length) continue;
    const exact = [want, ...preferred].map((tag) => same.find((l) => l.tag.toLowerCase() === tag.toLowerCase())).find(Boolean);
    return exact ?? same.find((l) => l.ready) ?? same[0];
  }
  return null;
}

// ---- What this device can (asked once, again when the shell says so) ----

export type SpeechState = { bridge: boolean; checked: boolean; availability: SpeechAvailability | null };
const NOTHING: SpeechState = { bridge: false, checked: false, availability: null };
let state = NOTHING;
let asked = 0;
let watched: SpeechBridge | null = null;
const listeners = new Set<() => void>();
const set = (next: SpeechState) => {
  state = next;
  for (const listener of [...listeners]) listener();
};
export const speechState = () => state;
export const serverSpeechState = () => NOTHING;
export function subscribeSpeech(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export async function checkSpeech(again = false, bridge: SpeechBridge | null = speechBridge()): Promise<SpeechAvailability | null> {
  if (!bridge) {
    if (!state.checked || state.bridge) set({ bridge: false, checked: true, availability: null });
    return null;
  }
  if (state.bridge && state.checked && !again) return state.availability;
  if (watched !== bridge) {
    watched = bridge;
    try {
      // A permission changed, a model loaded or removed.
      bridge.onChange?.(() => void checkSpeech(true, bridge));
    } catch {}
  }
  const mine = ++asked;
  const availability = await Promise.resolve()
    .then(() => bridge.availability())
    .then(
      (raw) => parseAvailability(raw, bridge),
      () => parseAvailability(null, bridge),
    );
  // Asked again meanwhile: that answer counts.
  if (mine === asked) set({ bridge: true, checked: true, availability });
  return availability;
}
export async function downloadSpeech(language: string, bridge: SpeechBridge | null = speechBridge()) {
  if (typeof bridge?.download !== "function") throw new SpeechError("download");
  try {
    await bridge.download(language);
  } catch (error) {
    throw new SpeechError(codeOf(error) === "error" ? "download" : codeOf(error));
  } finally {
    await checkSpeech(true, bridge);
  }
}
// For the tests.
export function resetSpeech() {
  state = NOTHING;
  watched = null;
  asked++;
}

// ---- Listening ----

// The page's microphone as 16-bit samples, a tenth of a second at a time.
export type PcmFeed = (track: MediaStreamTrack, onSamples: (samples: Int16Array) => void) => Promise<() => void>;
export const PCM_WORKLET = "/speech/pcm-worklet.js";
export const pcmFeed: PcmFeed = async (track, onSamples) => {
  const context = new AudioContext({ sampleRate: SPEECH_SAMPLE_RATE });
  try {
    await context.audioWorklet.addModule(PCM_WORKLET);
    const source = context.createMediaStreamSource(new MediaStream([track]));
    const node = new AudioWorkletNode(context, "flowplan-pcm", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit" });
    node.port.onmessage = (event) => onSamples(new Int16Array(event.data as ArrayBuffer));
    // Connected so that it runs; it puts out silence.
    source.connect(node).connect(context.destination);
    if (context.state === "suspended") await context.resume().catch(() => {});
    return () => {
      node.port.onmessage = null;
      source.disconnect();
      node.disconnect();
      void context.close().catch(() => {});
    };
  } catch (error) {
    void context.close().catch(() => {});
    throw error;
  }
};
function toBase64(samples: Int16Array) {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export type ListenOptions = {
  track: MediaStreamTrack;
  language: string;
  purpose: SpeechRequest["purpose"];
  audio: SpeechAvailability["audio"];
  onPartial?: (text: string) => void;
  onFinal: (text: string, times: { start?: number; end?: number }) => void;
  // Once, and nothing after it: the recognition is over.
  onError: (code: SpeechErrorCode) => void;
  // How loud the sound given to the shell is (audio "page").
  onLevel?: (level: number, ms: number) => void;
  bridge?: SpeechBridge | null;
  feed?: PcmFeed;
};
export type Listening = { stop: () => Promise<void>; cancel: () => void };
// Sound from before the shell listens (a permission being asked) waits, at
// most this long; how long the last results may take after stop().
const WAIT_CHUNKS = 300;
const STOP_MS = 15_000;

export function listen(o: ListenOptions): Listening {
  const bridge = o.bridge === undefined ? speechBridge() : o.bridge;
  const id = crypto.randomUUID();
  let over = false;
  let started = false;
  let partial = "";
  let waiting: string[] = [];
  // Sound thrown away while waiting: the shell's times begin that much later.
  let skippedMs = 0;
  let stopFeed: (() => void) | null = null;
  const end = () => {
    over = true;
    waiting = [];
    stopFeed?.();
    stopFeed = null;
  };
  // A guess nobody settled is still what was said.
  const settle = () => {
    const text = partial.trim();
    partial = "";
    if (text) o.onFinal(text, {});
  };
  const cancelHere = () => {
    try {
      bridge?.cancel(id);
    } catch {}
  };
  const fail = (code: SpeechErrorCode) => {
    if (over) return;
    end();
    cancelHere();
    settle();
    o.onError(code);
  };
  const hear = (raw: unknown) => {
    if (over || !raw || typeof raw !== "object") return;
    const e = raw as { type?: unknown; text?: unknown; start?: unknown; end?: unknown };
    if (e.type === "error") return fail(codeOf(raw));
    if (typeof e.text !== "string") return;
    if (e.type === "partial") {
      partial = e.text;
      o.onPartial?.(e.text);
    } else if (e.type === "final") {
      partial = "";
      const time = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v + skippedMs : undefined);
      o.onFinal(e.text, { start: time(e.start), end: time(e.end) });
    }
  };
  const give = (chunk: string) => {
    try {
      bridge!.audio!(id, chunk);
    } catch {
      fail("error");
    }
  };
  const starting = (async () => {
    if (!bridge) throw new SpeechError("unavailable");
    if (o.audio === "page") {
      const stop = await (o.feed ?? pcmFeed)(o.track, (samples) => {
        if (over) return;
        if (o.onLevel) {
          let sum = 0;
          for (const s of samples) sum += (s / 32768) ** 2;
          o.onLevel(Math.sqrt(sum / Math.max(1, samples.length)), (samples.length / SPEECH_SAMPLE_RATE) * 1000);
        }
        const chunk = toBase64(samples);
        if (started) return give(chunk);
        waiting.push(chunk);
        if (waiting.length > WAIT_CHUNKS) {
          waiting.shift();
          skippedMs += 100;
        }
      });
      if (over) return stop();
      stopFeed = stop;
    }
    await bridge.start({ id, purpose: o.purpose, language: o.language, sampleRate: SPEECH_SAMPLE_RATE }, hear);
    if (over) return cancelHere();
    started = true;
    for (const chunk of waiting) if (!over) give(chunk);
    waiting = [];
  })().catch((error) => fail(codeOf(error)));
  let stopping: Promise<void> | null = null;
  return {
    stop: () =>
      (stopping ??= (async () => {
        await starting;
        if (over) return;
        stopFeed?.();
        stopFeed = null;
        let timer: ReturnType<typeof setTimeout> | undefined;
        // The last results come before stop() answers.
        await Promise.race([Promise.resolve().then(() => bridge!.stop(id)).catch(() => {}), new Promise((done) => (timer = setTimeout(done, STOP_MS)))]);
        clearTimeout(timer);
        if (over) return;
        end();
        settle();
      })()),
    cancel: () => {
      if (over) return;
      end();
      cancelHere();
    },
  };
}

// ---- A recording's transcript ----

// The words of a microphone while it is recorded, with their times in the
// recording (`elapsed`: its length so far without pauses, in ms). When the
// recognition fails somewhere, `complete` is false: the server transcribes
// the recording as before, or – without one – what was heard is all.
export class SpeechTranscript {
  private listening: Listening | null = null;
  private parts: TranscriptSegment[] = [];
  private complete = true;
  private ending: Promise<void>[] = [];
  constructor(private o: Pick<ListenOptions, "track" | "language" | "audio" | "bridge" | "feed"> & { elapsed: () => number }) {}
  start() {
    if (!this.complete || this.listening) return;
    const from = this.o.elapsed();
    let spoke = -1;
    this.listening = listen({
      ...this.o,
      purpose: "transcript",
      onPartial: (text) => {
        if (spoke < 0 && text.trim()) spoke = this.o.elapsed();
      },
      onFinal: (text, times) => {
        const words = text.replace(/\s+/g, " ").trim();
        const now = this.o.elapsed();
        const last = this.parts.at(-1)?.end ?? 0;
        // Times of the shell; else from the first guess to now.
        const end = times.end !== undefined ? from + times.end : now;
        const start = times.start !== undefined ? from + times.start : spoke >= 0 ? spoke : Math.max(from, last * 1000);
        spoke = -1;
        if (words) this.parts.push({ start: Math.min(start, end) / 1000, end: end / 1000, text: words });
      },
      onError: () => {
        this.complete = false;
        this.listening = null;
      },
    });
  }
  pause() {
    if (this.listening) this.ending.push(this.listening.stop());
    this.listening = null;
  }
  async finish(): Promise<{ segments: TranscriptSegment[]; complete: boolean }> {
    this.pause();
    await Promise.all(this.ending);
    return { segments: this.parts.sort((a, b) => a.start - b.start), complete: this.complete };
  }
  cancel() {
    this.listening?.cancel();
    this.listening = null;
  }
}
// One for this microphone, where the device can right now; null: it cannot
// (no bridge, no permission, the language missing or not loaded).
const LANGUAGE_KEY = "flowplan.speech.language";
export function chosenSpeechLanguage(): string | null {
  try {
    return localStorage.getItem(LANGUAGE_KEY);
  } catch {
    return null;
  }
}
export function chooseSpeechLanguage(tag: string) {
  try {
    localStorage.setItem(LANGUAGE_KEY, tag);
  } catch {}
  for (const listener of [...listeners]) listener();
}
export async function speechTranscript(track: MediaStreamTrack, elapsed: () => number, locale: string, chosen: string | null = chosenSpeechLanguage()): Promise<SpeechTranscript | null> {
  const availability = await checkSpeech();
  if (!availability?.available || availability.permission === "denied") return null;
  const language = speechLanguage(availability.languages, chosen, locale, navigator.languages);
  return language?.ready ? new SpeechTranscript({ track, language: language.tag, audio: availability.audio, elapsed }) : null;
}
