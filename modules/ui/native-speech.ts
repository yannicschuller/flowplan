// Speech recognition on the device (#1481) through the native apps – one
// contract for all of them, version 1, in docs/specs/device-captions.md:
// Apple's recogniser in the iPhone, iPad and Mac apps, Android's on-device
// SpeechRecognizer, whisper.cpp in the desktop app. A shell that has it puts
// `speech` beside its other bridges (window.FlowplanApp.speech,
// window.FlowplanDesktop.speech), like the on-device AI (modules/ui/device.ts):
//
//   availability()                 whether it can, in which languages, what
//                                  is missing; never asks for a permission
//   download(language)             loads a language's model
//   start(request, onEvent)        listens; { partial | final | error }
//   audio(id, base64)              the page's microphone, when the shell
//                                  takes its sound from the page
//   stop(id) / cancel(id)          ends with / without the last result
//
// Used by live captions (modules/calls/ui/device-captions.ts), voice notes
// recorded in the page (modules/transcription/ui/voice-recorder.tsx) and the own
// microphone of meeting recordings (modules/meetings/meeting-recorder.ts). Without a
// bridge – every browser – nothing here does anything: the server's Whisper
// recognises, or nobody. Browser only, no server imports.
import { z } from "zod";
import type { TranscriptSegment } from "@/modules/shared/transcription";
import { storedObject } from "@/modules/shared/stored-object";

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
type ShellValue = Parameters<typeof storedObject.parse>[0];
export type SpeechBridge = {
  version: 1;
  // What a shell answers is read with parseAvailability and speechEvent.
  availability(): Promise<ShellValue>;
  start(request: SpeechRequest, onEvent: (event: ShellValue) => void): Promise<ShellValue>;
  stop(id: string): Promise<ShellValue>;
  cancel(id: string): void;
  audio?(id: string, base64: string): void;
  download?(language: string): Promise<ShellValue>;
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
const codeOf = (cause: unknown): SpeechErrorCode => {
  const code = z.object({ code: z.unknown().optional() }).safeParse(cause).data?.code;
  return CODES.find((item) => item === code) ?? "error";
};
export const SPEECH_SAMPLE_RATE = 16_000;

// ---- The bridge ----

type Host = { FlowplanApp?: { speech?: unknown } | null; FlowplanDesktop?: { speech?: unknown } | null };
const browserHost = (): Host | undefined => (typeof window === "undefined" ? undefined : window);
const speechBridgeSchema = z.custom<SpeechBridge>((bridge) =>
  z.util.isObject(bridge) &&
  bridge.version === 1 &&
  typeof bridge.availability === "function" &&
  typeof bridge.start === "function" &&
  typeof bridge.stop === "function" &&
  typeof bridge.cancel === "function"
);
export function speechBridge(host: Host | undefined = browserHost()): SpeechBridge | null {
  for (const candidate of [host?.FlowplanApp?.speech, host?.FlowplanDesktop?.speech]) {
    const bridge = speechBridgeSchema.safeParse(candidate);
    if (bridge.success) return bridge.data;
  }
  return null;
}
const shellLanguage = z.object({ tag: z.string().regex(/^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})*$/), ready: z.unknown().optional() });
export function parseAvailability(raw: ShellValue, bridge: Pick<SpeechBridge, "audio"> = {}): SpeechAvailability {
  const r = storedObject.safeParse(raw).data ?? {};
  const languages = (Array.isArray(r.languages) ? r.languages : [])
    .flatMap((l) => shellLanguage.safeParse(l).data ?? [])
    .slice(0, 200)
    .map((l) => ({ tag: l.tag.replace(/_/g, "-"), ready: l.ready === true }));
  const audio = r.audio === "page" ? "page" : "app";
  const available = r.available === true && languages.length > 0 && (audio === "app" || !!bridge.audio);
  return {
    available,
    ...(!available && { reason: REASONS.find((item) => item === r.reason) ?? "error" }),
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
const checkFailed = () => console.warn("Speech recognition check failed");
let asked = 0;
let watched: SpeechBridge | null = null;
const listeners = new Set<() => void>();
const set = (next: SpeechState) => {
  state = next;
  for (const listener of Array.from(listeners)) listener();
};
export const speechState = () => state;
export const serverSpeechState = () => NOTHING;
export function subscribeSpeech(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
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
      bridge.onChange?.(() => {
        checkSpeech(true, bridge).catch(checkFailed);
      });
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
  if (!bridge?.download) throw new SpeechError("download");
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
const audioFailed = () => console.warn("Speech audio unavailable");
const samplesBuffer = z.instanceof(ArrayBuffer);
export const pcmFeed: PcmFeed = async (track, onSamples) => {
  const context = new AudioContext({ sampleRate: SPEECH_SAMPLE_RATE });
  try {
    await context.audioWorklet.addModule(PCM_WORKLET);
    const source = context.createMediaStreamSource(new MediaStream([track]));
    const node = new AudioWorkletNode(context, "flowplan-pcm", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit" });
    node.port.onmessage = (event) => onSamples(new Int16Array(samplesBuffer.parse(event.data)));
    // Connected so that it runs; it puts out silence.
    source.connect(node).connect(context.destination);
    if (context.state === "suspended") await context.resume().catch(audioFailed);
    return () => {
      node.port.onmessage = null;
      source.disconnect();
      node.disconnect();
      context.close().catch(audioFailed);
    };
  } catch (error) {
    context.close().catch(audioFailed);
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
  // `guess`: a partial result the shell never settled.
  onFinal: (text: string, times: { start?: number; end?: number; guess?: boolean }) => void;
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

const time = z.number().nonnegative().optional().catch(undefined);
const shellEvent = z.object({ type: z.string(), text: z.string().optional().catch(undefined), start: time, end: time });
export function listen(o: ListenOptions): Listening {
  const bridge = o.bridge === undefined ? speechBridge() : o.bridge;
  const id = crypto.randomUUID();
  let over = false;
  let started = false;
  // stop() was called: no sound from after it.
  let closing = false;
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
    if (text) o.onFinal(text, { guess: true });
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
  const hear = (raw: ShellValue) => {
    const e = shellEvent.safeParse(raw).data;
    if (over || !e) return;
    if (e.type === "error") return fail(codeOf(raw));
    if (e.text === undefined) return;
    if (e.type === "partial") {
      partial = e.text;
      o.onPartial?.(e.text);
    } else if (e.type === "final") {
      partial = "";
      const later = (at: number | undefined) => (at === undefined ? undefined : at + skippedMs);
      o.onFinal(e.text, { start: later(e.start), end: later(e.end) });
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
        if (over || closing) return;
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
        closing = true;
        // The shell's own microphone, not listening yet: it would hear what is
        // said after stop. Given up; the server hears the recording.
        if (o.audio === "app" && !started) {
          await Promise.resolve();
          return fail("error");
        }
        // A shell that never answers must not hold the recording; one that
        // did not stop cleanly may owe the last words (fail(): incomplete).
        const answered = async <T,>(step: Promise<T>) => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const late = new Promise<boolean>((done) => (timer = setTimeout(() => done(false), STOP_MS)));
          const ok = await Promise.race([step.then(() => true, () => false), late]);
          clearTimeout(timer);
          return ok;
        };
        const begun = await answered(starting);
        if (over) return;
        if (!begun) return fail("error");
        stopFeed?.();
        stopFeed = null;
        // The last results come before stop() answers.
        const ended = await answered(Promise.resolve().then(async () => await bridge!.stop(id)));
        if (over) return;
        if (!ended) return fail("error");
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
    const own: Listening = listen({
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
        // The last words may be missing or wrong: the server hears it again.
        if (words && times.guess) this.complete = false;
        if (words) this.parts.push({ start: Math.min(start, end) / 1000, end: end / 1000, text: words });
      },
      onError: () => {
        this.complete = false;
        // One that ended at a pause does not take the present one away.
        if (this.listening === own) this.listening = null;
      },
    });
    this.listening = own;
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
  for (const listener of Array.from(listeners)) listener();
}
export async function speechTranscript(track: MediaStreamTrack, elapsed: () => number, locale: string, chosen: string | null = chosenSpeechLanguage()): Promise<SpeechTranscript | null> {
  const availability = await checkSpeech();
  if (!availability?.available || availability.permission === "denied") return null;
  const language = speechLanguage(availability.languages, chosen, locale, navigator.languages);
  return language?.ready ? new SpeechTranscript({ track, language: language.tag, audio: availability.audio, elapsed }) : null;
}
