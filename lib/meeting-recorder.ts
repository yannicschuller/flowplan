// Browser side of meeting recordings (#199, lib/meetings.ts): the
// microphone ("me") and – in the desktop app – the computer's sound
// ("others") as two MediaRecorders with one shared start, each sending
// 30-second pieces as they come. A piece stays here until the server
// confirmed it; after a lost connection the queue goes on by itself, and
// before "finish" the server is asked which pieces it has.
//
// System sound (desktop app, flowplan-desktop's preload): window.
// FlowplanDesktop.systemAudio says whether it works on this computer;
// armSystemAudio() makes the next getDisplayMedia answer without a picker
// with the loopback audio (and a screen video track this page stops at
// once). On macOS a missing "Screen & System Audio Recording" permission
// shows as reason "permission" – or, from 14.2, as an audio track that is
// already ended (or ends within a second).
//
// In a browser, Chrome and Edge can record everyone as well: capture
// "browser" asks getDisplayMedia for a tab's or the system's sound (the
// person picks it and ticks "share audio"), the video track is stopped at
// once. Firefox and Safari give no audio there (browserCapture() says why).
//
// Options: `mix` records microphone and call as one track ("mixed", Web
// Audio) instead of two – speakers then only come from the service's
// diarization. A level meter (onLevel, every 100 ms per source) and a
// warning when one source stays silent for 30 s while the other has sound
// (onSilentSource) are there for the block to show.
//
// The own microphone ("me", not the mixed track) is recognised on this
// device where the app can (#1481, lib/native-speech.ts): its words go along
// with "finish" and the server transcribes only the rest. The pieces are
// sent all the same – they are the recording, and what the server
// transcribes when the device failed.
import { serverMessage } from "./server-message";
import { speechTranscript, type SpeechTranscript } from "./native-speech";
import type { TranscriptSegment } from "./transcribe";
import { progressFetch, UploadCancelled, wholePercents } from "./progress-fetch";
import { explainFailure } from "./unreadable-file";
import { online, pause, sendAgain } from "./upload-retry";
import { MEETING_CHUNK_SECONDS, SilenceWatch, browserCaptureSupport, rmsLevel, type BrowserCapture, type MeetingTrack } from "./meeting-core";

type Bridge = {
  version?: string;
  systemAudio?: { supported: boolean; platform?: string; needsPermission?: boolean; reason?: string };
  armSystemAudio?: () => Promise<{ ok: boolean; reason?: string }>;
};
const bridge = () => (typeof window === "undefined" ? null : ((window as unknown as { FlowplanDesktop?: Bridge }).FlowplanDesktop ?? null));

// "browser": no desktop app; "update": an older desktop app; "permission",
// "os-version", "platform", "no-sound-server" (Linux without PulseAudio or
// PipeWire) and others from the desktop app.
export type SystemAudio = { supported: boolean; reason?: string; browser?: BrowserCapture };
export function systemAudioSupport(): SystemAudio {
  const d = bridge();
  // In a browser: whether "record all participants" (capture "browser") works.
  if (!d) return { supported: false, reason: "browser", browser: browserCapture() };
  if (!d.systemAudio || typeof d.armSystemAudio !== "function") return { supported: false, reason: "update" };
  if (!d.systemAudio.supported) return { supported: false, reason: d.systemAudio.reason || "platform" };
  return { supported: true };
}

// Tab or system sound through the browser's screen sharing.
export function browserCapture(): BrowserCapture {
  if (typeof navigator === "undefined") return { supported: false, reason: "unsupported" };
  const data = (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[]; mobile?: boolean } }).userAgentData;
  return browserCaptureSupport({
    userAgent: navigator.userAgent,
    brands: data?.brands?.map((b) => b.brand),
    mobile: data?.mobile,
    getDisplayMedia: typeof navigator.mediaDevices?.getDisplayMedia === "function",
  });
}

export function recorderMime() {
  if (typeof MediaRecorder === "undefined") return "";
  for (const type of ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"]) if (MediaRecorder.isTypeSupported(type)) return type;
  return "";
}

const call = async <T>(url: string, init: RequestInit = {}): Promise<T> => answerOf<T>(await fetch(url, init));
async function answerOf<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(serverMessage(String(data?.error || "Die Anfrage ist fehlgeschlagen."))) as Error & { status?: number; code?: string };
    error.status = response.status;
    error.code = data?.code;
    throw error;
  }
  return data as T;
}
const jsonPost = (body: unknown) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
export const postJson = <T>(url: string, body: unknown) => call<T>(url, jsonPost(body));
export const getJson = <T>(url: string) => call<T>(url, { cache: "no-store" });

// A tab's or the system's sound in Chrome/Edge: the person picks what to
// share; without "share audio" there is no audio track ("no-audio"),
// closing the picker is "cancelled".
async function browserStream(): Promise<{ stream: MediaStream | null; reason?: string }> {
  if (!browserCapture().supported) return { stream: null, reason: browserCapture().reason };
  let display: MediaStream;
  try {
    display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true, systemAudio: "include" } as DisplayMediaStreamOptions);
  } catch {
    return { stream: null, reason: "cancelled" };
  }
  for (const track of display.getVideoTracks()) track.stop();
  const audio = display.getAudioTracks()[0];
  if (!audio || audio.readyState === "ended") return { stream: null, reason: "no-audio" };
  return { stream: new MediaStream([audio]) };
}

// The system sound: armed, asked for, the video stopped. Null with the
// reason when it is not there.
async function systemStream(): Promise<{ stream: MediaStream | null; reason?: string }> {
  const d = bridge();
  if (!systemAudioSupport().supported || !d?.armSystemAudio) return { stream: null, reason: systemAudioSupport().reason };
  const armed = await d.armSystemAudio().catch(() => ({ ok: false, reason: "error" }));
  if (!armed.ok) return { stream: null, reason: armed.reason || "error" };
  let display: MediaStream;
  try {
    display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  } catch {
    return { stream: null, reason: "permission" };
  }
  for (const track of display.getVideoTracks()) track.stop();
  const audio = display.getAudioTracks()[0];
  // macOS 14.2+: without the permission the track arrives ended or ends at once.
  if (!audio || audio.readyState === "ended") return { stream: null, reason: "permission" };
  const ended = await new Promise<boolean>((done) => {
    const timer = setTimeout(() => done(audio.readyState === "ended"), 1000);
    audio.addEventListener("ended", () => (clearTimeout(timer), done(true)), { once: true });
  });
  if (ended) return { stream: null, reason: "permission" };
  return { stream: new MediaStream([audio]) };
}

// Running recordings by meeting: the block's view may be drawn again (the
// editor rebuilt, the page opened again) while the recording goes on.
const active = new Map<string, MeetingRecorder>();
export const activeRecorder = (meetingId: string) => active.get(meetingId) || null;

type Piece = { track: MeetingTrack; index: number; blob: Blob };
// `limitMs`: the longest this recording may be (the person's limit, #817,
// and what is left of the meeting's two hours); the block ends it there.
export type RecorderState = { phase: "starting" | "recording" | "paused" | "stopping" | "uploading" | "done"; elapsedMs: number; pending: number; offline: boolean; limitMs: number };

export class MeetingRecorder {
  private recorders = new Map<MeetingTrack, MediaRecorder>();
  private streams: MediaStream[] = [];
  private counts = new Map<MeetingTrack, number>();
  private queue: Piece[] = [];
  private pumping = false;
  private session = 0;
  private limitMs = 0;
  private startedAt = 0;
  private pausedAt = 0;
  private pausedMs = 0;
  private stopped = false;
  private speech: SpeechTranscript | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  tracks: MeetingTrack[] = [];
  systemReason: string | undefined;
  phase: RecorderState["phase"] = "starting";
  offline = false;

  constructor(
    private options: {
      meetingId: string;
      pageId: string;
      rowId?: string | null;
      consent: boolean;
      // The desktop app's system sound (window.FlowplanDesktop).
      system: boolean;
      // "browser": everyone in the call through the browser's screen sharing
      // (Chrome/Edge), instead of the desktop app's system sound.
      capture?: "desktop" | "browser";
      // Microphone and call as one track ("mixed") instead of two.
      mix?: boolean;
      // The spoken language, for the recognition on this device; `chosen`:
      // the block's own setting, not the interface's.
      language?: { tag: string; chosen: boolean };
      onState?: (state: RecorderState) => void;
      onError: (message: string) => void;
      // Loudness per source (0–1, RMS), every 100 ms.
      onLevel?: (levels: Partial<Record<"me" | "others", number>>) => void;
      // A source silent for 30 s while the other has sound.
      onSilentSource?: (source: "me" | "others") => void;
    },
  ) {}

  private listeners = new Set<(state: RecorderState) => void>();
  // The view that shows this recording now; answers a function to stop listening.
  subscribe(listener: (state: RecorderState) => void) {
    this.listeners.add(listener);
    listener(this.state());
    return () => void this.listeners.delete(listener);
  }
  state(): RecorderState {
    return { phase: this.phase, elapsedMs: this.elapsed(), pending: this.queue.length, offline: this.offline, limitMs: this.limitMs };
  }
  private emit() {
    const state = this.state();
    this.options.onState?.(state);
    for (const listener of this.listeners) listener(state);
  }
  elapsed() {
    if (!this.startedAt) return 0;
    const now = this.pausedAt || Date.now();
    return Math.max(0, now - this.startedAt - this.pausedMs);
  }
  private readonly online = () => {
    this.offline = false;
    void this.pump();
  };

  async start() {
    const mime = recorderMime();
    if (!mime || !navigator.mediaDevices?.getUserMedia) throw new Error(serverMessage("Dieser Browser kann keine Aufnahmen machen."));
    const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    this.streams.push(mic);
    let system: MediaStream | null = null;
    if (this.options.system || this.options.capture === "browser") {
      const result = this.options.capture === "browser" ? await browserStream() : await systemStream();
      system = result.stream;
      this.systemReason = result.reason;
      if (system) this.streams.push(system);
    }
    // One mixed track: both sources through Web Audio into one stream.
    let mixed: MediaStream | null = null;
    if (system && this.options.mix) {
      const context = this.audioContext();
      const destination = context.createMediaStreamDestination();
      context.createMediaStreamSource(mic).connect(destination);
      context.createMediaStreamSource(system).connect(destination);
      mixed = destination.stream;
    }
    this.tracks = mixed ? ["mixed"] : system ? ["me", "others"] : ["me"];
    const { language } = this.options;
    if (!mixed && language) this.speech = await speechTranscript(mic.getAudioTracks()[0], () => this.elapsed(), language.tag, ...(language.chosen ? [null] : [])).catch(() => null);
    try {
      const started = await postJson<{ session: number; offsetMs: number; maxMs?: number }>(`/api/meetings/${this.options.meetingId}/start`, {
        pageId: this.options.pageId,
        rowId: this.options.rowId || null,
        tracks: this.tracks,
        mime: mime.split(";")[0],
        consent: this.options.consent,
        // The server transcribes the pieces as they come.
        live: true,
        ...(this.speech ? { device: ["me"] } : {}),
      });
      this.session = started.session;
      this.limitMs = started.maxMs || 0;
    } catch (error) {
      this.release();
      throw error;
    }
    const streamOf: Record<MeetingTrack, MediaStream | null> = { me: mic, others: system, mixed };
    for (const track of this.tracks) {
      const recorder = new MediaRecorder(streamOf[track]!, { mimeType: mime, audioBitsPerSecond: 32_000 });
      this.counts.set(track, 0);
      recorder.ondataavailable = (event) => {
        if (!event.data?.size) return;
        const index = this.counts.get(track)!;
        this.counts.set(track, index + 1);
        this.queue.push({ track, index, blob: event.data });
        void this.pump();
      };
      this.recorders.set(track, recorder);
    }
    // One shared start for both tracks.
    this.startedAt = Date.now();
    for (const recorder of this.recorders.values()) recorder.start(MEETING_CHUNK_SECONDS * 1000);
    this.phase = "recording";
    this.speech?.start();
    active.set(this.options.meetingId, this);
    window.addEventListener("online", this.online);
    this.timer = setInterval(() => this.emit(), 500);
    this.meter(mic, system);
    this.emit();
  }

  private context: AudioContext | null = null;
  private meterTimer: ReturnType<typeof setInterval> | undefined;
  private audioContext() {
    this.context ??= new AudioContext();
    return this.context;
  }
  private levelListeners = new Set<(levels: Partial<Record<"me" | "others", number>>) => void>();
  private silentListeners = new Set<(source: "me" | "others") => void>();
  // The view that shows the level meter now; answers a function to stop listening.
  subscribeLevels(onLevel: (levels: Partial<Record<"me" | "others", number>>) => void, onSilentSource?: (source: "me" | "others") => void) {
    this.levelListeners.add(onLevel);
    if (onSilentSource) this.silentListeners.add(onSilentSource);
    return () => {
      this.levelListeners.delete(onLevel);
      if (onSilentSource) this.silentListeners.delete(onSilentSource);
    };
  }
  // An AnalyserNode per source, read every 100 ms (not while paused).
  private meter(mic: MediaStream, system: MediaStream | null) {
    if (typeof AudioContext === "undefined") return;
    try {
      const context = this.audioContext();
      const sources: ["me" | "others", AnalyserNode][] = [];
      for (const [name, stream] of [
        ["me", mic],
        ["others", system],
      ] as const) {
        if (!stream) continue;
        const analyser = context.createAnalyser();
        analyser.fftSize = 1024;
        context.createMediaStreamSource(stream).connect(analyser);
        sources.push([name, analyser]);
      }
      const samples = new Float32Array(1024);
      const watch = new SilenceWatch();
      this.meterTimer = setInterval(() => {
        if (this.phase !== "recording") return;
        const levels: Partial<Record<"me" | "others", number>> = {};
        for (const [name, analyser] of sources) {
          analyser.getFloatTimeDomainData(samples);
          levels[name] = rmsLevel(samples);
        }
        this.options.onLevel?.(levels);
        for (const listener of this.levelListeners) listener(levels);
        for (const source of watch.update(levels as Record<string, number>, Date.now()) as ("me" | "others")[]) {
          this.options.onSilentSource?.(source);
          for (const listener of this.silentListeners) listener(source);
        }
      }, 100);
    } catch {
      // No meter: the recording goes on without it.
    }
  }
  pause() {
    if (this.phase !== "recording") return;
    for (const r of this.recorders.values()) if (r.state === "recording") r.pause();
    this.pausedAt = Date.now();
    this.speech?.pause();
    this.phase = "paused";
    this.emit();
  }
  resume() {
    if (this.phase !== "paused") return;
    for (const r of this.recorders.values()) if (r.state === "paused") r.resume();
    this.pausedMs += Date.now() - this.pausedAt;
    this.pausedAt = 0;
    this.speech?.start();
    this.phase = "recording";
    this.emit();
  }
  private release() {
    this.speech?.cancel();
    for (const stream of this.streams) for (const track of stream.getTracks()) track.stop();
    this.streams = [];
    clearInterval(this.meterTimer);
    void this.context?.close().catch(() => {});
    this.context = null;
  }
  // Sends the queue in order; a failed piece stays and is tried again.
  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.queue.length) {
        const piece = this.queue[0];
        try {
          const params = new URLSearchParams({ session: String(this.session), track: piece.track, index: String(piece.index) });
          await call(`/api/meetings/${this.options.meetingId}/chunk?${params}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: piece.blob });
          this.queue.shift();
          this.offline = false;
        } catch (error) {
          const status = (error as { status?: number }).status;
          // Refused for good (too large, no right): stop and say so.
          if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) {
            this.options.onError((error as Error).message);
            this.queue.shift();
            continue;
          }
          this.offline = true;
          this.emit();
          await new Promise((r) => setTimeout(r, 3000));
          if (this.stopped && !navigator.onLine) await new Promise((r) => setTimeout(r, 2000));
        }
        this.emit();
      }
    } finally {
      this.pumping = false;
    }
  }
  // Stops, sends what is left and starts the processing.
  async stop(language: string) {
    if (this.phase === "paused") this.resume();
    const durationMs = this.elapsed();
    this.phase = "stopping";
    this.stopped = true;
    this.emit();
    // Before the microphone ends: the last words. Incomplete, or not a word
    // heard (a silent recording, or a recogniser that failed silently): the
    // server.
    const heard = await this.speech?.finish();
    const transcripts: { me?: TranscriptSegment[] } = heard?.complete && heard.segments.length ? { me: heard.segments } : {};
    await Promise.all(
      [...this.recorders.values()].map(
        (r) =>
          new Promise<void>((done) => {
            if (r.state === "inactive") return done();
            r.addEventListener("stop", () => done(), { once: true });
            r.stop();
          }),
      ),
    );
    this.release();
    clearInterval(this.timer);
    this.phase = "uploading";
    this.emit();
    // Until every piece is there (a lost connection waits).
    for (let attempt = 0; attempt < 200; attempt++) {
      await this.pump();
      while (this.pumping || this.queue.length) await new Promise((r) => setTimeout(r, 500));
      const { received } = await getJson<{ received: Partial<Record<MeetingTrack, number[]>> }>(`/api/meetings/${this.options.meetingId}/chunks?session=${this.session}`).catch(
        () => ({ received: null as null | Partial<Record<MeetingTrack, number[]>> }),
      );
      if (received && this.tracks.every((t) => (received[t] || []).length === this.counts.get(t))) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    window.removeEventListener("online", this.online);
    const parts = Object.fromEntries(this.tracks.map((t) => [t, this.counts.get(t) || 0]));
    if (Object.values(parts).some((n) => !n)) throw new Error(serverMessage("In der Aufnahme ist nichts angekommen."));
    const status = await postJson(`/api/meetings/${this.options.meetingId}/finish`, { session: this.session, parts, durationMs, language, ...(transcripts.me ? { transcripts } : {}) });
    this.phase = "done";
    active.delete(this.options.meetingId);
    this.emit();
    return status;
  }
  cancel() {
    active.delete(this.options.meetingId);
    for (const r of this.recorders.values()) if (r.state !== "inactive") r.stop();
    this.release();
    clearInterval(this.timer);
    window.removeEventListener("online", this.online);
  }
}

// Existing recordings (M4A, MP3, WAV, AAC, WebM …): one file with
// everyone, or the microphone and the call as two files.
const UPLOAD_CHUNK = 4 * 1024 * 1024;
async function fileDuration(file: File) {
  return await new Promise<number>((done) => {
    const audio = document.createElement("audio");
    const url = URL.createObjectURL(file);
    const finish = (ms: number) => {
      URL.revokeObjectURL(url);
      done(ms);
    };
    audio.preload = "metadata";
    audio.onloadedmetadata = () => finish(Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : 0);
    audio.onerror = () => finish(0);
    audio.src = url;
    setTimeout(() => finish(0), 8000);
  });
}
// A server that is restarting, or a proxy that lost it.
const AGAIN = new Set([408, 500, 502, 503, 504]);
// How long someone who cancels waits for the server at most.
const CANCEL_MS = 5_000;
// Each request goes out again after a lost connection: the server takes a
// piece twice, starts a session anew and finishes one only once. Cancelled or
// failed for good, the session is given up – the block would say "Recording
// stopped early" otherwise, and the pieces would stay on the server.
export async function uploadMeetingFiles(
  input: { meetingId: string; pageId: string; rowId?: string | null; consent: boolean; language: string; files: Partial<Record<MeetingTrack, File>> },
  {
    signal,
    onProgress,
    onStatus,
    send = progressFetch,
    duration = fileDuration,
    wait = pause,
  }: {
    signal?: AbortSignal;
    // 0 to 1, per whole percent.
    onProgress?: (share: number) => void;
    // Every answer's status (a 401 ends the session).
    onStatus?: (status: number) => void;
    // For the tests.
    send?: typeof progressFetch;
    duration?: (file: File) => Promise<number>;
    wait?: typeof pause;
  } = {},
) {
  const tracks = (Object.keys(input.files) as MeetingTrack[]).filter((t) => input.files[t]);
  const mime = input.files[tracks[0]]!.type || "audio/mpeg";
  const url = (action: string) => `/api/meetings/${input.meetingId}/${action}`;
  const ask = async <T>(to: string, init: Omit<Parameters<typeof progressFetch>[1], "signal">, progress: Parameters<typeof progressFetch>[2] = () => {}, ends = signal) => {
    const attempt = async () => {
      try {
        return await send(to, { ...init, signal: ends }, progress);
      } catch (error) {
        // A file that was moved or deleted meanwhile fails like a lost connection.
        throw ends?.aborted ? error : await explainFailure(error, reading);
      }
    };
    const response = await sendAgain(attempt, {
      again: (status) => AGAIN.has(status),
      stopped: () => !!signal?.aborted,
      wait: async (ms) => {
        await wait(ms, signal);
        await online(signal);
      },
    });
    onStatus?.(response.status);
    return await answerOf<T>(response);
  };
  const stopIfCancelled = () => {
    if (signal?.aborted) throw new UploadCancelled();
  };
  const total = tracks.reduce((sum, t) => sum + input.files[t]!.size, 0);
  const report = wholePercents(({ loaded }) => onProgress?.(total ? loaded / total : 0));
  let furthest = 0;
  const shown = (bytes: number) => report({ loaded: (furthest = Math.max(furthest, Math.min(total, bytes))), total });
  const cancelled = new Promise<number>((done) => signal?.addEventListener("abort", () => done(0), { once: true }));
  const parts: Partial<Record<MeetingTrack, number>> = {};
  let reading: File | undefined;
  let session = 0;
  let sent = 0;
  let durationMs = 0;
  try {
    // Cancelled at once: only its answer says what to give up.
    const late = new AbortController();
    signal?.addEventListener("abort", () => void pause(CANCEL_MS, late.signal).then(() => late.abort()), { once: true });
    ({ session } = await ask<{ session: number }>(
      url("start"),
      jsonPost({ pageId: input.pageId, rowId: input.rowId || null, tracks, mime: mime.split(";")[0], consent: input.consent }),
      undefined,
      late.signal,
    ));
    late.abort();
    stopIfCancelled();
    for (const track of tracks) {
      const file = (reading = input.files[track]!);
      durationMs = Math.max(durationMs, await Promise.race([duration(file), cancelled]));
      stopIfCancelled();
      const count = Math.max(1, Math.ceil(file.size / UPLOAD_CHUNK));
      for (let index = 0; index < count; index++) {
        const params = new URLSearchParams({ session: String(session), track, index: String(index) });
        const body = file.slice(index * UPLOAD_CHUNK, (index + 1) * UPLOAD_CHUNK);
        // All of it is there only with the server's answer, not with the last byte.
        await ask(`${url("chunk")}?${params}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body }, ({ loaded }) => shown(Math.min(total - 1, sent + Math.min(loaded, body.size))));
        sent += body.size;
        shown(sent);
      }
      parts[track] = count;
    }
    return await ask(url("finish"), jsonPost({ session, parts, durationMs, language: input.language }));
  } catch (error) {
    // One that did arrive in full stays (lib/meetings.ts). A dead connection
    // does not hold anyone up.
    if (session) {
      const enough = new AbortController();
      const gone = send(url("cancel"), { ...jsonPost({ session }), signal: enough.signal }, () => {}).catch(() => {});
      void wait(CANCEL_MS, enough.signal).then(() => enough.abort());
      await gone;
      enough.abort();
    }
    if (signal?.aborted) throw new UploadCancelled();
    throw error;
  }
}
