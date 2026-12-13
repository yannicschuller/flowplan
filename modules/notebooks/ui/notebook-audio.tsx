"use client";
// Audio in a notebook (like GoodNotes or Notability): record while writing,
// play back with the ink appearing as it was written. Server side:
// modules/notebooks/notebook-audio.ts; time marks and limits: modules/notebooks/ink/audio-sync.ts.
//
// - One button in the notebook bar opens the list of recordings (play,
//   rename, download, delete) with "Record" on top for editors.
// - Recording: a bar with the time, a level meter, pause/resume and stop.
//   Every stroke and text written meanwhile gets `rec: { id, t }`. Pieces go
//   to IndexedDB at once (audio-store.ts) and up to the server in chunks
//   while recording and at the end; a reload or crash leaves an unfinished
//   recording that the next visit offers to save. Three hours at most, and
//   no more than the storage left (checked before the start, with every
//   chunk and at the end); it stops by itself with a notice.
// - Playback: play/pause, scrub, 1×/1.5×/2×; ink of this recording not
//   reached yet is dimmed. "Play from here" (or a long press with a finger)
//   on a stroke jumps to when it was written.
import { displayDateTime } from "@/modules/shared/display-date";
import { useCallback, useMemo, useRef, useState, type RefObject } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useEventListener } from "@/modules/ui/ui/browser-effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import {
  DownloadSimple,
  HandTap,
  Microphone,
  Pause,
  PencilSimple,
  Play,
  Stop,
  Trash,
  Waveform,
  X,
} from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, ApiError, downloadBlob, isTransient, Modal } from "@/modules/ui/ui/ui";
import { useMenuPlacement } from "./ink/menu-placement";
import type { InkEditor } from "./ink/use-ink-editor";
import { addChunk, pendingSessions, removeSession, saveSession, sessionBlob, type StoredSession } from "./audio-store";
import { clientToPage } from "@/modules/shared/ink/coords";
import { hitItem } from "@/modules/notebooks/ink/geometry";
import type { InkItem } from "@/modules/shared/ink/model";
import {
  formatClock,
  nextUploadRange,
  pickRecordingFormat,
  recordingExt,
  recordingLimitMs,
  roomTooSmall,
  RECORDING_CHUNK_BYTES,
  RECORDING_MAX_MS,
  seekTimeOf,
  type NotebookRecording,
  type Playback,
  type RecordingFormat,
} from "@/modules/notebooks/ink/audio-sync";
import { serverMessage } from "@/modules/i18n/server-message";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";

type Info = { recordings: NotebookRecording[]; canEdit: boolean; room: number | null; chunkBytes: number };
type Live = {
  recorder: MediaRecorder;
  stream: MediaStream;
  context: AudioContext | null;
  session: StoredSession;
  format: RecordingFormat;
  limitMs: number;
  room: number | null;
  // Audio time: what ran before the last resume, and since when it runs.
  acc: number;
  since: number | null;
  queue: Promise<unknown>;
  wake: { release(): Promise<void> } | null;
  reason: string;
  uploaded: number;
};
type Status =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "recording" | "paused"; limitMs: number }
  | { kind: "uploading"; progress: number; name: string }
  | { kind: "failed"; session: StoredSession; message: string };

const SPEEDS = [1, 1.5, 2];
const SLICE_MS = 5000;
const LONG_PRESS_MS = 550;
class UploadError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}
async function uploadAnswer(response: Response) {
  const data: { size: number; finished?: boolean; recording?: NotebookRecording; error?: string } = await response.json().catch((cause) => {
    if (cause?.name === "AbortError") throw cause;
    throw new UploadError(serverMessage("Anfrage fehlgeschlagen"), response.ok ? 502 : response.status);
  });
  if (!response.ok) throw new UploadError(serverMessage(String(data?.error || "Anfrage fehlgeschlagen")), response.status);
  if (!Number.isSafeInteger(data?.size) || data.size < 0) throw new UploadError(serverMessage("Anfrage fehlgeschlagen"), 502);
  return data;
}
const appleWebKit = () => globalThis.navigator !== undefined && /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|CriOS|Edg|Firefox|FxiOS|Android/.test(navigator.userAgent);
const live = (live: Live) => live.acc + (live.since !== null ? performance.now() - live.since : 0);

export function useNotebookAudio({
  pageId,
  userId,
  editor,
  canEdit,
  scroller,
  onError,
  off = false,
}: {
  pageId: string;
  // The signed-in person: recordings on this device are theirs only (#505).
  userId: string;
  editor: InkEditor;
  canEdit: boolean;
  // Guests of an edit link (#280): no recordings.
  off?: boolean;
  // The scrolling box of the sheets: "play from here" listens there.
  scroller: RefObject<HTMLDivElement | null>;
  onError: (message: string) => void;
}) {
  const t = useT();
  const placeMenu = useMenuPlacement();
  const scope = useMemo(() => ({ userId, pageId, off }), [userId, pageId, off]);
  const active = useLiveRef(scope);
  const [displayed, setDisplayed] = useState(scope);
  const base = `/api/pages/${pageId}/recordings`;
  const { stampRef } = editor;
  const [info, setInfo] = useState<Info | null>(null);
  const [status, setStatusState] = useState<Status>({ kind: "idle" });
  const statusRef = useRef(status);
  const setStatus = useCallback((next: Status) => {
    if (active.current !== scope) return;
    statusRef.current = next;
    setStatusState(next);
  }, [active, scope]);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<StoredSession[]>([]);
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState<NotebookRecording | null>(null);
  const [newName, setNewName] = useState("");
  const [deleting, setDeleting] = useState<NotebookRecording | null>(null);
  const liveRef = useRef<Live | null>(null);
  const timers = useRef<{ tick?: ReturnType<typeof setInterval>; meter?: number; push?: ReturnType<typeof setInterval> }>({});
  const uploading = useRef<Promise<void> | null>(null);
  const lifetime = useRef<{ scope: typeof scope; signal: AbortSignal } | null>(null);
  const stillOwner = useCallback(() => (active.current ?? lifetime.current?.scope) === scope, [active, scope]);
  const reportFailure = useCallback((cause: Error) => {
    if (active.current === scope && lifetime.current && cause?.name !== "AbortError")
      onError(cause?.message || t("Anfrage fehlgeschlagen", "Request failed"));
  }, [active, onError, scope, t]);

  // ---- The list ----
  const load = useCallback(async (signal?: AbortSignal) => {
    if (scope.off) return null;
    const data = await api<Info>(base, undefined, {}, signal);
    if (!signal?.aborted && active.current === scope) setInfo(data);
    return data;
  }, [active, base, scope]);
  useAbortableTask(load, {
    onStart: () => {
      setDisplayed(scope);
      setInfo(null);
      setStatus({ kind: "idle" });
      setNotice(null);
      setMenu(false);
      setRenaming(null);
      setDeleting(null);
      closePlayer();
    },
    onError: (cause) => {
      if (cause.name !== "AbortError") console.warn("Notebook recordings could not be loaded");
    },
  });
  // Recordings left on this device (a reload, a crash, no connection);
  // one written to in the last moments is still running in another tab.
  const refreshPending = useCallback(async (signal?: AbortSignal) => {
    if (!canEdit || !userId || scope.off) return;
    const list = await pendingSessions(userId, pageId);
    if (signal?.aborted || active.current !== scope) return;
    const recordingId = liveRef.current?.session.id;
    setPending(list.filter((s) => s.id !== recordingId && !(s.state === "recording" && Date.now() - s.updatedAt < 20_000) && s.bytes > 0));
  }, [active, canEdit, pageId, scope, userId]);
  useAbortableTask(refreshPending, {
    onStart: () => setPending([]),
    onError: (cause) => {
      if (cause.name !== "AbortError") console.warn("Pending notebook recordings could not be loaded");
    },
  });

  // ---- Upload ----
  const statusOf = useCallback(async (id: string) => {
    const response = await fetch(`${base}?upload=${id}`, { cache: "no-store", credentials: "same-origin" });
    const data = await uploadAnswer(response);
    if ((data.finished !== true && data.finished !== false) || (data.finished && data.recording?.id !== id))
      throw new UploadError(serverMessage("Anfrage fehlgeschlagen"), 502);
    return data;
  }, [base]);
  // Sends what the server does not have yet; with `finish` the recording is
  // then stored. Resumes from the server's size (a retry, a reload).
  const send = useCallback(
    async (session: StoredSession, finish: boolean, onProgress?: (share: number) => void): Promise<NotebookRecording | null> => {
      const checkOwner = () => {
        if (!stillOwner()) throw new DOMException("Recording owner changed", "AbortError");
      };
      checkOwner();
      const state = await statusOf(session.id);
      if (state.finished) return state.recording || null;
      let size = state.size;
      const blob = await sessionBlob(session.id, session.mime);
      if (blob.size < session.bytes && size < session.bytes) throw new UploadError(serverMessage("Die Aufnahme ist unvollständig."), 409);
      const chunk = info?.chunkBytes || RECORDING_CHUNK_BYTES;
      let restarts = 0;
      for (let range = nextUploadRange(size, blob.size, chunk); range; range = nextUploadRange(size, blob.size, chunk)) {
        checkOwner();
        const query = new URLSearchParams({ upload: session.id, offset: String(range.start), type: session.mime });
        const response = await fetch(`${base}?${query}`, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: blob.slice(range.start, range.end),
          credentials: "same-origin",
        });
        if (response.status === 409 && restarts++ < 3) {
          checkOwner();
          const latest = await statusOf(session.id);
          if (latest.finished) return latest.recording || null;
          size = latest.size;
          continue;
        }
        const data = await uploadAnswer(response);
        if (data.size < range.end) throw new UploadError(serverMessage("Anfrage fehlgeschlagen"), 502);
        size = data.size;
        if (liveRef.current?.session.id === session.id) liveRef.current.uploaded = size;
        onProgress?.(blob.size ? size / blob.size : 1);
      }
      if (!finish) return null;
      checkOwner();
      const answer = await api<{ recording: NotebookRecording }>(base, { action: "finish", recId: session.id, name: session.name, durationMs: session.durationMs });
      return answer.recording;
    },
    [base, info?.chunkBytes, statusOf, stillOwner],
  );
  const finishUpload = useCallback(
    async (session: StoredSession) => {
      setStatus({ kind: "uploading", progress: 0, name: session.name });
      // Pieces sent while recording: wait for them, then go on from there.
      await uploading.current;
      let lastError: Error | undefined;
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const recording = await send(session, true, (progress) => setStatus({ kind: "uploading", progress, name: session.name }));
          if (recording?.id !== session.id) throw new UploadError(serverMessage("Anfrage fehlgeschlagen"), 502);
          await removeSession(session.id);
          if (active.current !== scope) return;
          setPending((list) => list.filter((item) => item.id !== session.id));
          setStatus({ kind: "idle" });
          setInfo((now) => (now ? { ...now, recordings: [...now.recordings.filter((r) => r.id !== recording.id), recording] } : now));
          setNotice(t(`„${session.name}“ ist gespeichert.`, `“${session.name}” is saved.`));
          if (lifetime.current) {
            load(lifetime.current.signal).catch(reportFailure);
            refreshPending().catch(reportFailure);
          }
          return;
        } catch (e) {
          lastError = e instanceof Error ? e : undefined;
          // Refused (too long, quota, rights): no point in trying again.
          if (lastError?.name === "AbortError" || attempt === 3) break;
          if ((e instanceof UploadError || e instanceof ApiError) && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) break;
          await new Promise((done) => setTimeout(done, 1500 * (attempt + 1)));
        }
      }
      const message =
        lastError?.message && lastError.name !== "AbortError" && !(lastError instanceof TypeError)
          ? lastError.message
          : t("Die Aufnahme konnte nicht hochgeladen werden. Sie bleibt auf diesem Gerät.", "The recording could not be uploaded. It stays on this device.");
      setStatus({ kind: "failed", session, message });
    },
    [active, load, refreshPending, reportFailure, scope, send, setStatus, t],
  );

  // ---- Recording ----
  const release = useCallback(() => {
    const now = liveRef.current;
    if (timers.current.tick) clearInterval(timers.current.tick);
    if (timers.current.push) clearInterval(timers.current.push);
    if (timers.current.meter) cancelAnimationFrame(timers.current.meter);
    timers.current = {};
    stampRef.current = null;
    if (!now) return;
    now.stream.getTracks().forEach((track) => track.stop());
    now.context?.close().catch(() => console.warn("Notebook audio context could not be closed"));
    now.wake?.release().catch(() => console.warn("Notebook wake lock could not be released"));
    setLevel(0);
  }, [stampRef]);
  const stop = useCallback((reason = "") => {
    const now = liveRef.current;
    if (!now || now.recorder.state === "inactive") return;
    now.reason = reason;
    if (now.since !== null) {
      now.acc += performance.now() - now.since;
      now.since = null;
    }
    now.recorder.stop();
  }, []);
  const togglePause = () => {
    const now = liveRef.current;
    if (!now) return;
    if (now.recorder.state === "recording") {
      now.recorder.pause();
      if (now.since !== null) now.acc += performance.now() - now.since;
      now.since = null;
      now.recorder.requestData();
      setStatus({ kind: "paused", limitMs: now.limitMs });
    } else if (now.recorder.state === "paused") {
      now.recorder.resume();
      now.since = performance.now();
      setStatus({ kind: "recording", limitMs: now.limitMs });
    }
  };

  const start = async () => {
    setMenu(false);
    setNotice(null);
    if (liveRef.current || statusRef.current.kind === "uploading" || statusRef.current.kind === "starting") return;
    // Plain http (#62): browsers offer the microphone only over HTTPS.
    if (!window.isSecureContext) return onError(t("Aufnehmen braucht HTTPS – diese Instanz läuft ohne.", "Recording needs HTTPS – this instance runs without it."));
    const format = globalThis.MediaRecorder === undefined ? null : pickRecordingFormat((m) => MediaRecorder.isTypeSupported(m), appleWebKit());
    if (!format || !navigator.mediaDevices?.getUserMedia) return onError(t("Dieser Browser kann nicht aufnehmen.", "This browser cannot record."));
    const signal = lifetime.current?.signal;
    if (!signal) return;
    setStatus({ kind: "starting" });
    closePlayer();
    // Room in the storage: before the microphone is asked for.
    const fresh = await load(signal).catch((cause) => {
      if (!isTransient(cause) || !info) throw cause;
      console.warn("Notebook recording capacity unavailable, using the last known limit");
      return info;
    });
    if (signal.aborted) return;
    if (!fresh?.canEdit) {
      setStatus({ kind: "idle" });
      return onError(t("Keine Berechtigung", "Permission denied"));
    }
    const room = fresh.room;
    if (roomTooSmall(room, format.bitsPerSecond)) {
      setStatus({ kind: "idle" });
      return onError(t("Der Speicher ist voll: Für eine Aufnahme ist kein Platz mehr.", "The storage is full: there is no room for a recording."));
    }
    const id = crypto.randomUUID();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      if (signal.aborted) return;
      setStatus({ kind: "idle" });
      const name = e instanceof Error ? e.name : undefined;
      if (name === "AbortError") return;
      return onError(
        name === "NotFoundError" || name === "OverconstrainedError"
          ? t("Kein Mikrofon gefunden.", "No microphone found.")
          : t(
              "Kein Zugriff auf das Mikrofon. Erlaube es in den Einstellungen des Browsers oder – in der App – unter Einstellungen › K-Note › Mikrofon.",
              "No access to the microphone. Allow it in the browser settings or – in the app – under Settings › K-Note › Microphone.",
            ),
      );
    }
    const stopTracks = () => stream.getTracks().forEach((track) => track.stop());
    if (signal.aborted) return stopTracks();
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, { mimeType: format.mime, audioBitsPerSecond: format.bitsPerSecond });
    } catch {
      stopTracks();
      setStatus({ kind: "idle" });
      return onError(t("Dieser Browser kann nicht aufnehmen.", "This browser cannot record."));
    }
    const startedAt = Date.now();
    const stamp = displayDateTime(startedAt);
    const session: StoredSession = {
      id,
      userId,
      pageId,
      mime: format.mime,
      name: t(`Aufnahme ${stamp}`, `Recording ${stamp}`),
      startedAt,
      durationMs: 0,
      updatedAt: startedAt,
      bytes: 0,
      chunks: 0,
      state: "recording",
    };
    signal.addEventListener("abort", stopTracks, { once: true });
    let persisted: boolean;
    try {
      persisted = await saveSession(session);
    } catch (cause) {
      stopTracks();
      throw cause;
    } finally {
      signal.removeEventListener("abort", stopTracks);
    }
    if (signal.aborted) {
      await removeSession(session.id);
      return;
    }
    const limitMs = recordingLimitMs(room, format.bitsPerSecond);
    const now: Live = { recorder, stream, context: null, session, format, limitMs, room, acc: 0, since: performance.now(), queue: Promise.resolve(), wake: null, reason: "", uploaded: 0 };
    liveRef.current = now;
    let chunkFailed = false;
    recorder.ondataavailable = (event) => {
      if (!event.data?.size) return;
      now.queue = now.queue.then(async () => {
        if (chunkFailed) return;
        now.session = await addChunk({ ...now.session, durationMs: Math.round(live(now)) }, event.data);
        // The storage left fills up: stop before the server refuses.
        if (now.room !== null && now.session.bytes > now.room * 0.97 && now.recorder.state !== "inactive")
          stop(t("Die Aufnahme wurde beendet: Der Speicher ist voll.", "The recording was stopped: the storage is full."));
      }).catch((cause) => {
        chunkFailed = true;
        stop(t("Die Aufnahme wurde unterbrochen.", "The recording was interrupted."));
        reportFailure(cause);
      });
    };
    recorder.onstop = () => {
      release();
      liveRef.current = null;
      now.queue = now.queue.then(async () => {
        const session = { ...now.session, durationMs: Math.round(Math.min(live(now), RECORDING_MAX_MS)), state: "stopped" as const, updatedAt: Date.now() };
        now.session = session;
        if (!(await saveSession(session)) && persisted) console.warn("Notebook recording is only available in memory");
        if (!stillOwner()) return;
        setElapsed(session.durationMs);
        if (chunkFailed) {
          setStatus({ kind: "failed", session, message: t("Die Aufnahme wurde unterbrochen.", "The recording was interrupted.") });
          return;
        }
        if (now.reason) setNotice(now.reason);
        await finishUpload(session);
      }).catch((cause) => {
        setStatus({ kind: "failed", session: now.session, message: t("Die Aufnahme wurde unterbrochen.", "The recording was interrupted.") });
        reportFailure(cause);
      });
    };
    recorder.onerror = () => stop(t("Die Aufnahme wurde unterbrochen.", "The recording was interrupted."));
    // The microphone went away (another app took it, the device was unplugged).
    const track = stream.getAudioTracks()[0];
    track?.addEventListener("ended", () => stop(t("Das Mikrofon ist nicht mehr verfügbar; die Aufnahme wurde beendet.", "The microphone is no longer available; the recording was stopped.")));
    // iPad/iPhone: in the background (or with a call) the system mutes the
    // microphone of a web view. Paused, so the time marks stay true.
    track?.addEventListener("mute", () => {
      if (liveRef.current !== now || now.recorder.state !== "recording") return;
      togglePause();
      setNotice(t("Die Aufnahme ist pausiert: Das Mikrofon war nicht verfügbar (App im Hintergrund, Anruf).", "The recording is paused: the microphone was unavailable (app in the background, a call)."));
    });
    try {
      recorder.start(SLICE_MS);
    } catch (cause) {
      release();
      liveRef.current = null;
      await removeSession(session.id);
      throw cause;
    }
    // New ink carries the moment.
    stampRef.current = () => (liveRef.current === now ? { id: now.session.id, t: live(now) } : null);
    setElapsed(0);
    setStatus({ kind: "recording", limitMs });
    // Level meter.
    try {
      const browser: Window & { webkitAudioContext?: typeof AudioContext } = window;
      const Context = window.AudioContext || browser.webkitAudioContext;
      if (Context) {
        const context = new Context();
        now.context = context;
        const analyser = context.createAnalyser();
        analyser.fftSize = 1024;
        context.createMediaStreamSource(stream).connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
        let last = 0;
        const frame = (time: number) => {
          if (liveRef.current !== now) return;
          if (time - last > 80) {
            last = time;
            analyser.getByteTimeDomainData(data);
            let sum = 0;
            for (const v of data) sum += ((v - 128) / 128) ** 2;
            setLevel(now.recorder.state === "recording" ? Math.min(1, Math.sqrt(sum / data.length) * 3) : 0);
          }
          timers.current.meter = requestAnimationFrame(frame);
        };
        timers.current.meter = requestAnimationFrame(frame);
      }
    } catch {
      console.warn("Notebook audio meter unavailable");
    }
    timers.current.tick = setInterval(() => {
      const ms = live(now);
      setElapsed(ms);
      if (ms >= now.limitMs)
        stop(
          now.limitMs >= RECORDING_MAX_MS
            ? t("Die Aufnahme wurde nach drei Stunden beendet (die Höchstlänge).", "The recording was stopped after three hours (the maximum).")
            : t("Die Aufnahme wurde beendet: Mehr passt nicht in den Speicher.", "The recording was stopped: no more fits into the storage."),
        );
    }, 250);
    // While recording, what is on this device goes up every half minute.
    timers.current.push = setInterval(() => {
      if (uploading.current || now.session.bytes - now.uploaded < 256 * 1024) return;
      uploading.current = now.queue
        .then(async () => {
          if (liveRef.current === now) await send(now.session, false);
        })
        .catch((cause) => {
          if (cause?.name !== "AbortError") console.warn("Notebook audio upload interrupted, retrying from stored chunks");
        })
        .finally(() => { uploading.current = null; });
    }, 30_000);
    if (!persisted)
      setNotice(t("Dieser Browser speichert die Aufnahme nicht zwischen: Bitte die Seite bis zum Ende nicht neu laden.", "This browser does not keep the recording in between: please do not reload the page until it ends."));
    // A pending screen lock must not delay the recording limit or outlive the recorder.
    try {
      const lock = await navigator.wakeLock?.request("screen");
      if (!lock) return;
      if (liveRef.current !== now || recorder.state === "inactive") await lock.release();
      else now.wake = lock;
    } catch (cause) {
      if (!(cause instanceof Error && cause.name === "AbortError")) console.warn("Notebook screen wake lock unavailable");
    }
  };
  // The tab goes to the background: what was recorded so far is kept.
  useSubscription(() => {
    const controller = new AbortController();
    lifetime.current = { scope, signal: controller.signal };
    const hidden = () => {
      const now = liveRef.current;
      if (document.visibilityState === "hidden" && now?.recorder.state === "recording") now.recorder.requestData();
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", hidden);
      controller.abort();
      // Leaving the notebook ends the recording (it is saved).
      const now = liveRef.current;
      if (now && now.recorder.state !== "inactive") now.recorder.stop();
    };
  }, [scope]);

  const discard = async (session: StoredSession) => {
    await removeSession(session.id);
    if (!stillOwner()) return;
    setPending((list) => list.filter((item) => item.id !== session.id));
    if (statusRef.current.kind === "failed" && statusRef.current.session.id === session.id) setStatus({ kind: "idle" });
    await api(base, { action: "discard", recId: session.id });
  };

  // ---- Playback ----
  const audio = useRef<HTMLAudioElement | null>(null);
  const [current, setCurrent] = useState<NotebookRecording | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [seekMode, setSeekMode] = useState(false);
  const pendingSeek = useRef<number | null>(null);
  const playAudio = () => {
    const element = audio.current;
    element?.play().catch((cause) => {
      if (element !== audio.current || cause?.name === "AbortError" || element.error) return;
      setPlaying(false);
      onError(t("Die Aufnahme kann hier nicht abgespielt werden.", "The recording cannot be played here."));
    });
  };
  const closePlayer = () => {
    audio.current?.pause();
    setCurrent(null);
    setPlaying(false);
    setSeekMode(false);
    setTime(0);
  };
  const open = (recording: NotebookRecording, at = 0, play = true) => {
    setMenu(false);
    if (current?.id !== recording.id) {
      setCurrent(recording);
      setTime(at);
      pendingSeek.current = at;
    } else if (audio.current) {
      audio.current.currentTime = at / 1000;
      setTime(at);
    }
    if (play) setTimeout(playAudio, 0);
  };
  useLayoutSync(() => {
    const el = audio.current;
    if (el && current) el.playbackRate = speed;
  }, [speed, current]);
  // The time while playing, a few times a second (the ink follows).
  useSubscription(() => {
    if (!playing) return () => undefined;
    let frame = 0;
    const step = () => {
      const el = audio.current;
      if (el) setTime(Math.round((el.currentTime * 1000) / 100) * 100);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  const playback: Playback = useMemo(() => (current ? { id: current.id, t: time } : null), [current, time]);
  const known = useMemo(() => new Map((info?.recordings || []).map((r) => [r.id, r])), [info?.recordings]);

  // ---- "Play from here" ----
  const itemAt = useCallback(
    (x: number, y: number): InkItem | null => {
      const root = scroller.current;
      const layer = document.elementFromPoint(x, y)?.closest?.<HTMLElement>(".ink-layer[data-page]");
      if (!root || !layer || !root.contains(layer)) return null;
      const box = layer.querySelector<SVGSVGElement>("svg.ink-strokes")?.viewBox.baseVal;
      if (!box?.width) return null;
      const size = { width: box.width, height: box.height };
      const rect = layer.getBoundingClientRect();
      const at = clientToPage(x, y, rect, size);
      const tolerance = 10 / (rect.width / size.width || 1);
      const items = editor.docRef.current.pages[layer.dataset.page || ""] || [];
      for (let i = items.length - 1; i >= 0; i--) if (items[i].rec && known.has(items[i].rec!.id) && hitItem(items[i], at, tolerance)) return items[i];
      return null;
    },
    [editor.docRef, known, scroller],
  );
  const seekTo = useCallback(
    (item: InkItem) => {
      const target = seekTimeOf(item);
      const recording = target && known.get(target.id);
      if (!target || !recording) return false;
      open(recording, target.t, true);
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [known, current],
  );
  useSubscription(() => {
    const root = scroller.current;
    if (!root || !known.size) return () => undefined;
    let press: { id: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;
    const cancel = () => {
      if (press) clearTimeout(press.timer);
      press = null;
    };
    const down = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(".ink-ui")) return;
      if (seekMode) {
        const item = itemAt(event.clientX, event.clientY);
        // The tap is the player's, not the pen's.
        event.preventDefault();
        event.stopPropagation();
        if (item) seekTo(item);
        else setNotice(t("Dort wurde während einer Aufnahme nichts geschrieben.", "Nothing there was written during a recording."));
        return;
      }
      // A long press of a finger that does not draw (pen-only), or anyone's
      // on a notebook they only read.
      const fingerFree = event.pointerType === "touch" && (editor.penOnly || !canEdit);
      if (!fingerFree && !(event.pointerType === "mouse" && !canEdit)) return;
      cancel();
      const { clientX: x, clientY: y, pointerId: id } = event;
      press = {
        id,
        x,
        y,
        timer: setTimeout(() => {
          press = null;
          const item = itemAt(x, y);
          if (item) seekTo(item);
        }, LONG_PRESS_MS),
      };
    };
    const move = (event: PointerEvent) => {
      if (press && event.pointerId === press.id && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) cancel();
    };
    root.addEventListener("pointerdown", down, true);
    root.addEventListener("pointermove", move, true);
    root.addEventListener("pointerup", cancel, true);
    root.addEventListener("pointercancel", cancel, true);
    return () => {
      cancel();
      root.removeEventListener("pointerdown", down, true);
      root.removeEventListener("pointermove", move, true);
      root.removeEventListener("pointerup", cancel, true);
      root.removeEventListener("pointercancel", cancel, true);
    };
  }, [canEdit, editor.penOnly, itemAt, known.size, scroller, seekMode, seekTo, t]);
  useEventListener(seekMode ? globalThis.window : null, "keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    setSeekMode(false);
  }, true);
  useLayoutSync(() => {
    const root = scroller.current;
    if (!root) return;
    if (seekMode) root.setAttribute("data-audio-seek", "true");
    else root.removeAttribute("data-audio-seek");
  }, [scroller, seekMode]);

  // ---- The menu ----
  useEventListener(menu ? globalThis.document : null, "pointerdown", (event) => {
    if (!(event.target instanceof Element && event.target.closest(".notebook-audio-anchor"))) setMenu(false);
  }, true);
  useEventListener(menu ? globalThis.window : null, "keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    setMenu(false);
  }, true);
  const download = async (recording: NotebookRecording) => {
    setMenu(false);
    try {
      const response = await fetch(`/api/files/${recording.fileId}`, { credentials: "same-origin" });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (active.current === scope) downloadBlob(`${recording.name}.${recordingExt(recording.mime)}`, blob);
    } catch (cause) {
      if (active.current === scope && !(cause instanceof Error && cause.name === "AbortError")) onError(t("Die Aufnahme konnte nicht geladen werden.", "The recording could not be loaded."));
    }
  };
  const rename = async () => {
    const recording = renaming;
    setRenaming(null);
    if (!recording || !newName.trim() || newName.trim() === recording.name) return;
    try {
      const answer = await api<{ recording: NotebookRecording }>(base, { action: "rename", recId: recording.id, name: newName.trim() });
      if (active.current !== scope) return;
      setInfo((now) => (now ? { ...now, recordings: now.recordings.map((r) => (r.id === recording.id ? answer.recording : r)) } : now));
      if (current?.id === recording.id) setCurrent(answer.recording);
    } catch (e) {
      reportFailure(e instanceof Error ? e : new Error());
    }
  };
  const remove = async () => {
    const recording = deleting;
    setDeleting(null);
    if (!recording) return;
    try {
      await api(base, { action: "delete", recId: recording.id });
      if (active.current !== scope) return;
      if (current?.id === recording.id) closePlayer();
      setInfo((now) => (now ? { ...now, recordings: now.recordings.filter((r) => r.id !== recording.id) } : now));
    } catch (e) {
      reportFailure(e instanceof Error ? e : new Error());
    }
  };

  const recordingNow = status.kind === "recording" || status.kind === "paused";
  const recordings = info?.recordings || [];
  const mayRecord = canEdit && !!info?.canEdit;
  const show = mayRecord || recordings.length > 0;
  const date = (at: number) => displayDateTime(at);

  const button = show ? (
    <div className="notebook-menu-anchor notebook-audio-anchor">
      <button
        type="button"
        className={`icon-button notebook-audio-button${recordingNow ? " is-recording" : current ? " active" : ""}`}
        aria-label={t("Aufnahmen", "Recordings")}
        title={t("Aufnahmen", "Recordings")}
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu(!menu)}
      >
        <Microphone size={18} weight={recordingNow ? "fill" : "regular"} />
      </button>
      {menu && (
        <div ref={placeMenu} className="ink-menu notebook-menu notebook-menu-end notebook-audio-menu max-h-[min(theme(--spacing-fixed-420),70dvh)] overflow-y-auto" role="menu" aria-label={t("Aufnahmen", "Recordings")}>
          {mayRecord && (
            <button type="button" role="menuitem" className="notebook-audio-record" disabled={status.kind !== "idle" && status.kind !== "failed"} onClick={() => {
              start().catch((cause) => {
                if (statusRef.current.kind === "starting") setStatus({ kind: "idle" });
                reportFailure(cause);
              });
            }}>
              <span className="notebook-audio-dot flex-none w-fixed-12 h-fixed-12 rounded-[50%] [background:theme(--color-recording)]" aria-hidden="true" /> {recordingNow ? t("Aufnahme läuft …", "Recording …") : t("Aufnahme starten", "Start recording")}
            </button>
          )}
          {recordings.length === 0 ? (
            <p className="notebook-audio-empty m-[theme(--spacing-fixed-4)_theme(--spacing-fixed-10)_theme(--spacing-fixed-6)] text-secondary-text [font-size:var(--text-md)] [line-height:1.4]">{t("Noch keine Aufnahmen. Während einer Aufnahme Geschriebenes erscheint beim Abspielen im Takt.", "No recordings yet. What you write during a recording appears in step when it plays.")}</p>
          ) : (
            <ul className="notebook-audio-list display-grid gap-fixed-2 m-[0] p-[0] [list-style:none]" aria-label={t("Aufnahmen dieses Notizbuchs", "Recordings of this notebook")}>
              {recordings.map((r) => (
                <li key={r.id} className={current?.id === r.id ? "is-current" : undefined}>
                  <button type="button" role="menuitem" className="notebook-audio-item" onClick={() => open(r)}>
                    <Play size={15} weight="fill" />
                    <span className="notebook-audio-name display-grid min-w-[0]">
                      <strong>{r.name}</strong>
                      <small>
                        {formatClock(r.durationMs)} · {date(r.createdAt)}
                      </small>
                    </span>
                  </button>
                  <span className="notebook-audio-actions flex flex-none">
                    <button type="button" className="icon-button" aria-label={t(`„${r.name}“ herunterladen`, `Download “${r.name}”`)} title={t("Herunterladen", "Download")} onClick={() => { download(r).catch(reportFailure); }}>
                      <DownloadSimple size={15} />
                    </button>
                    {mayRecord && (
                      <>
                        <button
                          type="button"
                          className="icon-button"
                          aria-label={t(`„${r.name}“ umbenennen`, `Rename “${r.name}”`)}
                          title={t("Umbenennen", "Rename")}
                          onClick={() => (setMenu(false), setNewName(r.name), setRenaming(r))}
                        >
                          <PencilSimple size={15} />
                        </button>
                        <button type="button" className="icon-button danger" aria-label={t(`„${r.name}“ löschen`, `Delete “${r.name}”`)} title={t("Löschen", "Delete")} onClick={() => (setMenu(false), setDeleting(r))}>
                          <Trash size={15} />
                        </button>
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  ) : null;

  const limit = status.kind === "recording" || status.kind === "paused" ? status.limitMs : RECORDING_MAX_MS;
  const firstPending = pending[0];
  const bar = (
    <>
      {recordingNow && (
        <div className={`notebook-audio-bar flex flex-wrap items-center [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)] [font-size:var(--text-md)] is-recording${status.kind === "paused" ? " is-paused" : ""}`} role="region" aria-label={t("Aufnahme", "Recording")}>
          <span className="notebook-audio-live w-fixed-12 h-fixed-12 rounded-[50%]
            [background:theme(--color-recording)]" aria-hidden="true" />
          <strong className="notebook-audio-time [font-variant-numeric:tabular-nums] min-w-[3.4em]" aria-live="off">
            {formatClock(elapsed)}
          </strong>
          <small className="notebook-audio-limit text-secondary-text [font-variant-numeric:tabular-nums]">
            {status.kind === "paused" ? t("Pausiert", "Paused") : t(`von ${formatClock(limit)}`, `of ${formatClock(limit)}`)}
          </small>
          <span className="notebook-audio-meter flex-[1_1_theme(--spacing-fixed-80)] max-w-fixed-220 h-fixed-6 rounded-[theme(--spacing-fixed-3)] [background:var(--hover)] overflow-hidden" role="meter" aria-label={t("Pegel", "Level")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
            <span style={{ transform: `scaleX(${level})` }} />
          </span>
          <button type="button" className="icon-button" aria-label={status.kind === "paused" ? t("Aufnahme fortsetzen", "Resume recording") : t("Aufnahme pausieren", "Pause recording")} title={status.kind === "paused" ? t("Fortsetzen", "Resume") : t("Pausieren", "Pause")} onClick={togglePause}>
            {status.kind === "paused" ? <Microphone size={18} /> : <Pause size={18} weight="fill" />}
          </button>
          <button type="button" className="button notebook-audio-stop" onClick={() => stop()}>
            <Stop size={16} weight="fill" /> {t("Beenden", "Stop")}
          </button>
        </div>
      )}
      {status.kind === "starting" && (
        <div className="notebook-audio-bar flex flex-wrap items-center [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)] [font-size:var(--text-md)]" role="status">
          <Microphone size={18} /> {t("Mikrofon wird geöffnet …", "Opening the microphone …")}
        </div>
      )}
      {status.kind === "uploading" && (
        <div className="notebook-audio-bar flex flex-wrap items-center [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)] [font-size:var(--text-md)]" role="status">
          <Waveform size={18} />
          <span className="notebook-audio-upload flex-[1_1_theme(--spacing-fixed-200)]">{t(`„${status.name}“ wird hochgeladen … ${Math.round(status.progress * 100)} %`, `Uploading “${status.name}” … ${Math.round(status.progress * 100)} %`)}</span>
          <progress max={1} value={status.progress} aria-label={t("Hochladen", "Uploading")} />
        </div>
      )}
      {status.kind === "failed" && (
        <div className="notebook-audio-bar flex flex-wrap items-center [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)] [font-size:var(--text-md)] is-error" role="alert">
          <span>{status.message}</span>
          <button type="button" className="button" onClick={() => { finishUpload(status.session).catch(reportFailure); }}>
            {t("Erneut versuchen", "Try again")}
          </button>
          <button type="button" className="button" onClick={() => { discard(status.session).catch(reportFailure); }}>
            {t("Verwerfen", "Discard")}
          </button>
        </div>
      )}
      {status.kind === "idle" && firstPending && (
        <div className="notebook-audio-bar flex flex-wrap items-center [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)] [font-size:var(--text-md)]" role="status">
          <Waveform size={18} />
          <span>
            {t(
              `Eine nicht gespeicherte Aufnahme ist auf diesem Gerät: „${firstPending.name}“ (${formatClock(firstPending.durationMs)}).`,
              `An unsaved recording is on this device: “${firstPending.name}” (${formatClock(firstPending.durationMs)}).`,
            )}
          </span>
          <button type="button" className="button primary" onClick={() => { finishUpload(firstPending).catch(reportFailure); }}>
            {t("Speichern", "Save")}
          </button>
          <button type="button" className="button" onClick={() => { discard(firstPending).catch(reportFailure); }}>
            {t("Verwerfen", "Discard")}
          </button>
        </div>
      )}
      {current && !recordingNow && (
        <div className="notebook-audio-bar flex flex-wrap items-center [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)] [font-size:var(--text-md)] notebook-audio-player" role="region" aria-label={t(`Wiedergabe: ${current.name}`, `Playback: ${current.name}`)}>
          <audio
            ref={audio}
            src={`/api/files/${current.fileId}`}
            preload="metadata"
            onLoadedMetadata={(e) => {
              const el = e.currentTarget;
              el.playbackRate = speed;
              if (pendingSeek.current !== null) {
                el.currentTime = pendingSeek.current / 1000;
                pendingSeek.current = null;
              }
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={(e) => {
              setPlaying(false);
              setTime(Math.max(current.durationMs, e.currentTarget.currentTime * 1000));
            }}
            onSeeked={(e) => setTime(Math.round(e.currentTarget.currentTime * 1000))}
            onError={() => onError(t("Die Aufnahme kann hier nicht abgespielt werden.", "The recording cannot be played here."))}
          />
          <button
            type="button"
            className="icon-button notebook-audio-play"
            aria-label={playing ? t("Pause", "Pause") : t("Abspielen", "Play")}
            title={playing ? t("Pause", "Pause") : t("Abspielen", "Play")}
            onClick={() => {
              const el = audio.current;
              if (!el) return;
              if (el.paused) playAudio();
              else el.pause();
            }}
          >
            {playing ? <Pause size={18} weight="fill" /> : <Play size={18} weight="fill" />}
          </button>
          <span className="notebook-audio-time [font-variant-numeric:tabular-nums] min-w-[3.4em]">{formatClock(time)}</span>
          <input
            type="range"
            className="notebook-audio-scrub flex-[1_1_theme(--spacing-fixed-160)] accent-(--blue)"
            min={0}
            max={Math.max(1, current.durationMs)}
            step={100}
            value={Math.min(time, current.durationMs)}
            aria-label={t("Position", "Position")}
            aria-valuetext={`${formatClock(time)} / ${formatClock(current.durationMs)}`}
            onChange={(e) => {
              const ms = Number(e.target.value);
              setTime(ms);
              if (audio.current) audio.current.currentTime = ms / 1000;
            }}
          />
          <span className="notebook-audio-time [font-variant-numeric:tabular-nums] min-w-[3.4em] is-total">{formatClock(current.durationMs)}</span>
          <button
            type="button"
            className="button notebook-audio-speed [font-variant-numeric:tabular-nums]"
            aria-label={t(`Geschwindigkeit ${speed}×`, `Speed ${speed}×`)}
            title={t("Geschwindigkeit", "Speed")}
            onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])}
          >
            {speed.toLocaleString(LOCALE_TAG)}×
          </button>
          <button
            type="button"
            className={`icon-button${seekMode ? " active" : ""}`}
            aria-pressed={seekMode}
            aria-label={t("Ab hier abspielen: auf Geschriebenes tippen", "Play from here: tap something written")}
            title={t("Ab hier abspielen: auf Geschriebenes tippen", "Play from here: tap something written")}
            onClick={() => setSeekMode(!seekMode)}
          >
            <HandTap size={18} />
          </button>
          <button type="button" className="icon-button" aria-label={t("Wiedergabe schließen", "Close playback")} title={t("Schließen", "Close")} onClick={closePlayer}>
            <X size={16} />
          </button>
        </div>
      )}
      {notice && (
        <p className="notebook-notice flex items-center gap-fixed-8 m-[0] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-12)] [font-size:var(--text-md)]" role="status">
          {notice}
          <button type="button" className="icon-button" aria-label={t("Hinweis schließen", "Dismiss")} onClick={() => setNotice(null)}>
            <X size={14} />
          </button>
        </p>
      )}
      <Modal sheet open={!!renaming} onClose={() => setRenaming(null)} title={t("Aufnahme umbenennen", "Rename recording")}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            rename().catch(reportFailure);
          }}
        >
          <input className="input" value={newName} maxLength={120} autoFocus aria-label={t("Name", "Name")} onChange={(e) => setNewName(e.target.value)} />
          <div className="modal-actions">
            <button type="button" className="button" onClick={() => setRenaming(null)}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button type="submit" className="button primary">
              {t("Umbenennen", "Rename")}
            </button>
          </div>
        </form>
      </Modal>
      <Modal sheet open={!!deleting} onClose={() => setDeleting(null)} title={t("Aufnahme löschen?", "Delete recording?")}>
        <p>
          {t(
            "Die Aufnahme kommt in den Papierkorb (Medien). Das Geschriebene bleibt; es erscheint beim Abspielen nur nicht mehr im Takt.",
            "The recording goes to the trash (media). What was written stays; it just no longer appears in step during playback.",
          )}
        </p>
        <div className="modal-actions">
          <button type="button" className="button" onClick={() => setDeleting(null)}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="button" className="button danger-solid" onClick={() => { remove().catch(reportFailure); }}>
            {t("Löschen", "Delete")}
          </button>
        </div>
      </Modal>
    </>
  );

  if (displayed !== scope) return { button: null, bar: <></>, playback: null, recording: false };
  return { button, bar, playback, recording: recordingNow };
}
