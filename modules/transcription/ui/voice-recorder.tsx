"use client";
// Records a voice note in the browser (MediaRecorder); the recording is
// uploaded as audio and turned into text: on this device where the app
// around the page recognises speech (modules/ui/native-speech.ts, #1481) – with
// nothing of the server's transcription and its minutes –, otherwise by the
// server, if it has Whisper.
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { displayDateTime } from "@/modules/shared/display-date";
import { LOCALE_TAG, PAGE_LOCALE } from "@/modules/i18n/locale-tag";
import { formatTimestamp } from "@/modules/shared/format-timestamp";
import { useT } from "@/modules/i18n/ui/i18n";
import { useCallback, useRef, useState } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { Microphone, Stop, Trash } from "@phosphor-icons/react";
import { Modal } from "@/modules/ui/ui/ui";
import type { AiAvailability } from "@/modules/ui/ui/ai-context";
import type { Transcript } from "@/modules/shared/transcription";
import { speechTranscript, type SpeechTranscript } from "@/modules/ui/native-speech";
import { transcriptionQuota } from "@/modules/transcription/transcribe-client";
import { minutesLeftText, minutesUsedUp } from "@/modules/transcription/transcription-quota-text";
import { TRANSCRIBE_MAX_SECONDS } from "@/modules/shared/transcription";

function pickType() {
  if (globalThis.MediaRecorder === undefined) return "";
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((t) =>
    MediaRecorder.isTypeSupported(t),
  ) || "";
}

function stopThen(rec: MediaRecorder | null, after: () => void) {
  try {
    if (rec?.state === "recording") rec.stop();
  } finally {
    after();
  }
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
  onInsert: (file: File, transcribe: boolean, summarize: boolean, actions: boolean, seconds: number, transcript: Transcript | null) => void;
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
  const [file, setFile] = useState<File | null>(null);
  const [toText, setToText] = useState(transcription);
  const [summary, setSummary] = useState(false);
  const [tasks, setTasks] = useState(false);
  const session = useRef<{ requesting: boolean } | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  // The words as this device hears them while recording; `own` once it is
  // done and heard everything (or the server could not do it anyway).
  const speech = useRef<SpeechTranscript | null>(null);
  const [own, setOwn] = useState<{ transcript: Transcript; complete: boolean } | null>(null);
  const showQuota = open && transcription;
  const { data: quota = null } = usePanelQuery(["transcription-quota", showQuota], transcriptionQuota, showQuota);
  const usedUp = transcription && !own && minutesUsedUp(quota);
  const canText = transcription || !!own;
  const maxSeconds = transcription && quota ? Math.max(1, Math.min(TRANSCRIBE_MAX_SECONDS, quota.recordingMaxSeconds || TRANSCRIBE_MAX_SECONDS)) : TRANSCRIBE_MAX_SECONDS;
  const maxRef = useLiveRef(maxSeconds);
  const leftText = transcription && quota ? minutesLeftText(quota, t) : null;
  const stopAll = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);
  useLayoutSync(() => {
    if (!open) return;
    session.current = { requesting: false };
    return () => {
      session.current = null;
      // Detach the recorder before stopping it: its onstop fires
      // asynchronously, after this reset, and must not bring back the
      // recording the user discarded by closing (#759).
      const rec = recorder.current;
      recorder.current = null;
      speech.current?.cancel();
      speech.current = null;
      stopThen(rec, stopAll);
    };
  }, [open, stopAll]);
  const preview = (audio: HTMLAudioElement | null) => {
    if (!audio || !file) return;
    const url = URL.createObjectURL(file);
    audio.src = url;
    return () => URL.revokeObjectURL(url);
  };
  if (!open && (state !== "idle" || seconds || file || error || own)) {
    setState("idle");
    setSeconds(0);
    setFile(null);
    setError("");
    setOwn(null);
  }
  const start = async () => {
    const active = session.current;
    if (!active || active.requesting || recorder.current) return;
    setError("");
    setOwn(null);
    const type = pickType();
    // Plain http (#62): browsers offer the microphone only over HTTPS.
    if (!window.isSecureContext)
      return setError(t("Aufnehmen braucht HTTPS – diese Instanz läuft ohne.", "Recording needs HTTPS – this instance runs without it."));
    if (!type || !navigator.mediaDevices?.getUserMedia)
      return setError(t("Dieser Browser kann nicht aufnehmen.", "This browser cannot record."));
    active.requesting = true;
    const acquire = async () => {
      try {
        const input = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (session.current !== active) {
          input.getTracks().forEach((track) => track.stop());
          return null;
        }
        stream.current = input;
        return input;
      } catch {
        if (session.current !== active) return null;
        setError(t("Kein Zugriff auf das Mikrofon. Erlaube es in den Browser-Einstellungen.", "No access to the microphone. Allow it in the browser settings."));
        return null;
      }
    };
    const input = await acquire().finally(() => {
      active.requesting = false;
    });
    if (!input) return;
    const chunks: Blob[] = [];
    // Speech at 32 kbit/s: two hours stay below 30 MB.
    const rec = new MediaRecorder(input, { mimeType: type, audioBitsPerSecond: 32_000 });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const began = Date.now();
    let ended = 0;
    const mic = input.getAudioTracks()[0];
    // Asked beside the recording, which never waits for it.
    if (mic)
      speechTranscript(mic, () => (ended || Date.now()) - began, PAGE_LOCALE)
        .then((heard) => {
          if (!heard || ended || recorder.current !== rec) return;
          speech.current = heard;
          heard.start();
        })
        .catch(() => console.warn("Speech recognition on this device unavailable"));
    rec.onstop = async () => {
      if (recorder.current !== rec) return; // cancelled by closing the dialog
      ended = Date.now();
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
      recorder.current = null;
      stopAll();
      const base = type.split(";")[0];
      const ext = base.includes("mp4") ? "m4a" : base.includes("ogg") ? "ogg" : "webm";
      const stamp = displayDateTime(Date.now()).replace(/[ :]/g, "-");
      setFile(new File(chunks, t(`Sprachnotiz-${stamp}.${ext}`, `Voice-note-${stamp}.${ext}`), { type: base }));
      setState("done");
    };
    recorder.current = rec;
    rec.start(1000);
    setSeconds(0);
    setState("recording");
    let elapsed = 0;
    timer.current = setInterval(() => {
      if (recorder.current !== rec || rec.state !== "recording") return;
      elapsed += 1;
      setSeconds(elapsed);
      if (maxRef.current !== null && elapsed >= maxRef.current) rec.stop();
    }, 1000);
  };
  const startRecording = () => {
    const active = session.current;
    start().catch(() => {
      if (session.current !== active) return;
      recorder.current = null;
      stopAll();
      setError(t("Dieser Browser kann nicht aufnehmen.", "This browser cannot record."));
    });
  };
  return (
    <Modal sheet open={open} onClose={onClose} title={t("Sprachnotiz", "Voice note")}>
      <div className="voice-recorder">
        {state === "recording" ? (
          <>
            <span className="voice-live rounded-[50%] [background:theme(--color-recording)]" aria-hidden="true" />
            <strong className="voice-time [font-size:var(--text-display-34)] [font-weight:650] [font-variant-numeric:tabular-nums]" aria-live="polite">{formatTimestamp(seconds)}</strong>
            <small>{t("Höchstens", "At most")}{" "}{Math.floor(maxSeconds / 60)} {t("Minuten", "minutes")}</small>
            {quota && transcription && quota.leftSeconds !== null && quota.leftSeconds < maxSeconds && seconds >= quota.leftSeconds && (
              <small className="voice-quota text-center warn" role="status">{t("Länger als deine übrigen Transkriptionsminuten – die Aufnahme wird nur als Audio eingefügt werden können.", "Longer than your remaining transcription minutes – the recording can only be inserted as audio.")}</small>
            )}
            <button type="button" className="button primary voice-button" onClick={() => recorder.current?.stop()}>
              <Stop size={18} weight="fill" /> {t("Aufnahme beenden", "Stop recording")}
            </button>
          </>
        ) : state === "finishing" ? (
          <small role="status">{t("Der Text wird fertig …", "Finishing the text …")}</small>
        ) : state === "done" && file ? (
          <>
            <audio controls ref={preview} aria-label={t("Aufnahme anhören", "Listen to the recording")} />
            <small>{formatTimestamp(seconds)} · {(file.size / 1024 / 1024).toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })} MB</small>
            {canText ? (
              <label className="voice-option flex-row items-center gap-fixed-8 m-[0] [font-weight:400]">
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
            {usedUp && <small className="voice-quota text-center warn" role="status">{t("Deine Transkriptionsminuten für diesen Monat sind aufgebraucht.", "Your transcription minutes for this month are used up.")}</small>}
            {canText && summarize !== "hidden" && (
              <label className="voice-option flex-row items-center gap-fixed-8 m-[0] [font-weight:400]" title={summarize === "blocked" ? summarizeHint : undefined}>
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
              <label className="voice-option flex-row items-center gap-fixed-8 m-[0] [font-weight:400]" title={actions === "blocked" ? summarizeHint : undefined}>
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
              <button type="button" className="button primary" onClick={() =>
                  onInsert(file, canText && toText && !usedUp, canText && toText && !usedUp && summary && summarize === "ok", canText && toText && !usedUp && tasks && actions === "ok", seconds, own?.transcript ?? null)
                }>
                {t("Einfügen", "Insert")}
              </button>
            </div>
          </>
        ) : (
          <>
            <button type="button" className="voice-start" onClick={startRecording} aria-label={t("Aufnahme starten", "Start recording")}>
              <Microphone size={34} />
            </button>
            <small>{t("Tippen, um die Aufnahme zu starten", "Tap to start recording")}</small>
            {leftText && <small className={`voice-quota text-center${usedUp ? " warn" : ""}`}>{leftText}</small>}
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
