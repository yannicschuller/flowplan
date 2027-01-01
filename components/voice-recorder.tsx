"use client";
// Records a voice note in the browser (MediaRecorder); the recording is
// uploaded as audio and turned into text: on this device where the app
// around the page recognises speech (lib/native-speech.ts, #1481) – with
// nothing of the server's transcription and its minutes –, otherwise by the
// server, if it has Whisper.
import { clockOptions } from "@/lib/clock";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { formatTimestamp } from "@/lib/transcript";
import { useT } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { Microphone, Stop, Trash } from "@phosphor-icons/react";
import { Modal } from "./ui";
import { useAnnounced } from "./focus-after";
import type { AiAvailability } from "./ai-context";
import type { Transcript } from "@/lib/transcribe";
import { speechTranscript, type SpeechTranscript } from "@/lib/native-speech";
import { PAGE_LOCALE } from "@/lib/locale-tag";
import { transcriptionQuota } from "@/lib/transcribe-client";
import { minutesLeftText, minutesUsedUp, type TranscriptionQuotaInfo } from "@/lib/transcription-quota-text";

// Meetings up to two hours; long recordings are uploaded in chunks.
const MAX_SECONDS = 2 * 60 * 60;
function pickType() {
  if (typeof MediaRecorder === "undefined") return "";
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((t) =>
    MediaRecorder.isTypeSupported(t),
  ) || "";
}

export function VoiceRecorder({
  open,
  transcription,
  onClose,
  onInsert,
  summarize = "hidden",
  summarizeHint = "",
  actions = "hidden",
}: {
  open: boolean;
  transcription: boolean;
  onClose: () => void;
  // The dialog steps aside until the recording is uploaded; when that fails
  // (the page stays open then) it comes back with the recording.
  onInsert: (file: File, transcribe: boolean, summarize: boolean, actions: boolean, seconds: number, transcript: Transcript | null) => Promise<void>;
  // A summary of the transcript by the AI ("summarize"), below it.
  summarize?: AiAvailability;
  summarizeHint?: string;
  // "Aufgaben und Zusammenfassung erzeugen" through the AI actions preview.
  actions?: AiAvailability;
}) {
  const t = useT();
  const [state, setState] = useState<"idle" | "recording" | "finishing" | "done">("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [away, setAway] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [toText, setToText] = useState(transcription);
  const [summary, setSummary] = useState(false);
  const [tasks, setTasks] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  // The clock while recording: ends it.
  const endClock = useRef<(() => void) | null>(null);
  // Which start is under way; closing the dialog ends it.
  const asked = useRef(0);
  // The words as this device hears them while recording; `own` once it is
  // done and heard everything (or the server could not do it anyway).
  const speech = useRef<SpeechTranscript | null>(null);
  const [own, setOwn] = useState<{ transcript: Transcript; complete: boolean } | null>(null);
  // The person's transcription minutes and longest recording (#817).
  const [quota, setQuota] = useState<TranscriptionQuotaInfo | null>(null);
  useEffect(() => {
    if (!open || !transcription) return;
    let live = true;
    void transcriptionQuota().then((q) => live && setQuota(q));
    return () => {
      live = false;
    };
  }, [open, transcription]);
  const usedUp = transcription && !own && minutesUsedUp(quota);
  const canText = transcription || !!own;
  // The recording stops at the longest recording the person may make.
  const maxSeconds = transcription && quota ? Math.max(1, Math.min(MAX_SECONDS, quota.recordingMaxSeconds || MAX_SECONDS)) : MAX_SECONDS;
  const maxRef = useRef(maxSeconds);
  maxRef.current = maxSeconds;
  const leftText = transcription && quota ? minutesLeftText(quota, t) : null;
  const stopAll = () => {
    endClock.current?.();
    endClock.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };
  useEffect(() => {
    if (!open) {
      // Detach the recorder before stopping it: its onstop fires
      // asynchronously, after this reset, and must not bring back the
      // recording the user discarded by closing (#759).
      const rec = recorder.current;
      recorder.current = null;
      asked.current++;
      if (rec?.state === "recording") rec.stop();
      speech.current?.cancel();
      speech.current = null;
      setOwn(null);
      stopAll();
      setState("idle");
      setSeconds(0);
      setFile(null);
      setError("");
    }
  }, [open]);
  useEffect(() => () => (asked.current++, speech.current?.cancel(), stopAll()), []);
  useEffect(() => {
    if (!file) return setUrl("");
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  const start = async () => {
    setError("");
    setOwn(null);
    const type = pickType();
    // Plain http (#62): browsers offer the microphone only over HTTPS.
    if (!window.isSecureContext)
      return setError(t("Aufnehmen braucht HTTPS – diese Instanz läuft ohne.", "Recording needs HTTPS – this instance runs without it."));
    if (!type || !navigator.mediaDevices?.getUserMedia)
      return setError(t("Dieser Browser kann nicht aufnehmen.", "This browser cannot record."));
    const mine = ++asked.current;
    try {
      const allowed = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Closed while the browser still asked: the microphone goes off again.
      if (asked.current !== mine) return allowed.getTracks().forEach((track) => track.stop());
      stream.current = allowed;
    } catch {
      if (asked.current !== mine) return;
      return setError(t("Kein Zugriff auf das Mikrofon. Erlaube es in den Browser-Einstellungen.", "No access to the microphone. Allow it in the browser settings."));
    }
    const chunks: Blob[] = [];
    // Speech at 32 kbit/s: two hours stay below 30 MB.
    const rec = new MediaRecorder(stream.current, { mimeType: type, audioBitsPerSecond: 32_000 });
    const began = Date.now();
    let ended = 0;
    // By the clock: a tab in the background calls a timer seldom, and the
    // recording goes on. Looked at with every piece of it as well.
    const look = () => {
      if (rec.state !== "recording") return;
      const passed = Math.floor((Date.now() - began) / 1000);
      setSeconds(passed);
      if (passed >= maxRef.current) rec.stop();
    };
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
      look();
    };
    const mic = stream.current.getAudioTracks()[0];
    // Asked beside the recording, which never waits for it.
    const asking = mic ? speechTranscript(mic, () => (ended || Date.now()) - began, PAGE_LOCALE).catch(() => null) : Promise.resolve(null);
    void asking.then((s) => {
      if (!s || ended || recorder.current !== rec) return;
      speech.current = s;
      s.start();
    });
    rec.onstop = async () => {
      if (recorder.current !== rec) return; // cancelled by closing the dialog
      ended = Date.now();
      setSeconds(Math.floor((ended - began) / 1000));
      const heard = speech.current;
      speech.current = null;
      if (heard) {
        setState("finishing");
        const { segments, complete } = await heard.finish();
        if (recorder.current !== rec) return;
        if (segments.length && (complete || !transcription)) {
          setOwn({ transcript: { text: segments.map((s) => s.text).join(" "), segments, speakers: false, duration: (ended - began) / 1000 }, complete });
          setToText(true);
        }
      }
      stopAll();
      const base = type.split(";")[0];
      const ext = base.includes("mp4") ? "m4a" : base.includes("ogg") ? "ogg" : "webm";
      const stamp = new Date().toLocaleString(LOCALE_TAG, clockOptions({ dateStyle: "short", timeStyle: "short" })).replace(/[/:, ]+/g, "-");
      setFile(new File(chunks, t(`Sprachnotiz-${stamp}.${ext}`, `Voice-note-${stamp}.${ext}`), { type: base }));
      setState("done");
    };
    recorder.current = rec;
    rec.start(1000);
    setSeconds(0);
    setState("recording");
    const timer = setInterval(look, 250);
    document.addEventListener("visibilitychange", look);
    endClock.current = () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  };
  const insert = async () => {
    if (!file || away) return;
    const asText = canText && toText && !usedUp;
    setAway(true);
    try {
      await onInsert(file, asText, asText && summary && summarize === "ok", asText && tasks && actions === "ok", seconds, own?.transcript ?? null);
    } finally {
      setAway(false);
    }
  };
  const body = useRef<HTMLDivElement>(null);
  // Only the phase is said, never the running time.
  useAnnounced(state === "recording" ? t("Aufnahme läuft", "Recording||running") : state === "finishing" ? t("Der Text wird fertig …", "Finishing the text …") : state === "done" ? t("Aufnahme beendet", "Recording finished") : "", body);
  return (
    <Modal sheet open={open && !away} onClose={onClose} dirty={state !== "idle"} discardText={t("Aufnahme verwerfen?", "Discard the recording?")} title={t("Sprachnotiz", "Voice note")}>
      <div className="voice-recorder" ref={body}>
        {state === "recording" ? (
          <>
            <span className="voice-live" aria-hidden="true" />
            <strong className="voice-time" role="timer">{formatTimestamp(seconds)}</strong>
            <small>{t("Höchstens", "At most")}{" "}{Math.floor(maxSeconds / 60)} {t("Minuten", "minutes")}</small>
            {quota && transcription && quota.leftSeconds !== null && quota.leftSeconds < maxSeconds && seconds >= quota.leftSeconds && (
              <small className="voice-quota warn" role="status">{t("Länger als deine übrigen Transkriptionsminuten – die Aufnahme wird nur als Audio eingefügt werden können.", "Longer than your remaining transcription minutes – the recording can only be inserted as audio.")}</small>
            )}
            <button type="button" className="button primary voice-button" onClick={() => recorder.current?.stop()}>
              <Stop size={18} weight="fill" /> {t("Aufnahme beenden", "Stop recording")}
            </button>
          </>
        ) : state === "finishing" ? (
          <small>{t("Der Text wird fertig …", "Finishing the text …")}</small>
        ) : state === "done" && file ? (
          <>
            {url && <audio controls src={url} aria-label={t("Aufnahme anhören", "Listen to the recording")} />}
            <small>{formatTimestamp(seconds)} · {(file.size / 1024 / 1024).toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })} MB</small>
            {canText ? (
              <label className="voice-option">
                <input type="checkbox" checked={toText && !usedUp} disabled={usedUp} onChange={(e) => setToText(e.target.checked)} />
                {t("Gesprochenes als Text einfügen", "Insert the spoken words as text")}
              </label>
            ) : null}
            {own && (
              <small className="muted">
                {own.complete
                  ? t("Der Text wurde auf diesem Gerät erkannt.", "The text was recognised on this device.")
                  : t("Der Text wurde auf diesem Gerät erkannt; ein Teil fehlt, weil die Erkennung ausgefallen ist.", "The text was recognised on this device; a part is missing because the recognition failed.")}
              </small>
            )}
            {usedUp && <small className="voice-quota warn" role="status">{t("Deine Transkriptionsminuten für diesen Monat sind aufgebraucht.", "Your transcription minutes for this month are used up.")}</small>}
            {canText && summarize !== "hidden" && (
              <label className="voice-option" title={summarize === "blocked" ? summarizeHint : undefined}>
                <input
                  type="checkbox"
                  checked={summary && toText && summarize === "ok"}
                  disabled={!toText || summarize === "blocked"}
                  onChange={(e) => setSummary(e.target.checked)}
                />
                {t("Danach mit KI zusammenfassen", "Then summarise with AI")}
                {summarize === "blocked" && <small className="muted"> · {summarizeHint}</small>}
              </label>
            )}
            {canText && actions !== "hidden" && (
              <label className="voice-option" title={actions === "blocked" ? summarizeHint : undefined}>
                <input
                  type="checkbox"
                  checked={tasks && toText && actions === "ok"}
                  disabled={!toText || actions === "blocked"}
                  onChange={(e) => setTasks(e.target.checked)}
                />
                {t("Aufgaben und Zusammenfassung erzeugen", "Generate tasks and summary")}
                <small className="muted"> · {t("als Vorschlag, den du bestätigst", "as a proposal you confirm")}</small>
              </label>
            )}
            {!canText && (
              <small className="muted">{t("Transkription ist auf diesem Server nicht eingerichtet; die Aufnahme wird als Audio eingefügt.", "Transcription is not set up on this server; the recording is inserted as audio.")}</small>
            )}
            <div className="modal-actions">
              <button type="button" className="button" onClick={() => { setFile(null); setState("idle"); }}>
                <Trash size={16} /> {t("Verwerfen", "Discard")}
              </button>
              <button type="button" className="button primary" onClick={() => void insert()}>
                {t("Einfügen", "Insert")}
              </button>
            </div>
          </>
        ) : (
          <>
            <button type="button" className="voice-start" onClick={() => void start()} aria-label={t("Aufnahme starten", "Start recording")}>
              <Microphone size={34} />
            </button>
            <small>{t("Tippen, um die Aufnahme zu starten", "Tap to start recording")}</small>
            {leftText && <small className={`voice-quota${usedUp ? " warn" : ""}`}>{leftText}</small>}
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
