"use client";
// Records a voice note in the browser (MediaRecorder); the recording is
// uploaded as audio and, if the server has Whisper, turned into text.
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { displayDateTime } from "@/modules/shared/display-date";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { formatTimestamp } from "@/modules/shared/format-timestamp";
import { useT } from "@/modules/i18n/ui/i18n";
import { useCallback, useRef, useState } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { Microphone, Stop, Trash } from "@phosphor-icons/react";
import { Modal } from "@/modules/ui/ui/ui";
import type { AiAvailability } from "@/modules/ui/ui/ai-context";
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
  onInsert: (file: File, transcribe: boolean, summarize: boolean, actions: boolean, seconds: number) => void;
  // A summary of the transcript by the AI ("summarize"), below it.
  summarize?: AiAvailability;
  summarizeHint?: string;
  // "Aufgaben und Zusammenfassung erzeugen" through the AI actions preview.
  actions?: AiAvailability;
}) {
  const t = useT();
  const [state, setState] = useState<"idle" | "recording" | "done">("idle");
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
  const showQuota = open && transcription;
  const { data: quota = null } = usePanelQuery(["transcription-quota", showQuota], transcriptionQuota, showQuota);
  const usedUp = transcription && minutesUsedUp(quota);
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
      stopThen(rec, stopAll);
    };
  }, [open, stopAll]);
  const preview = (audio: HTMLAudioElement | null) => {
    if (!audio || !file) return;
    const url = URL.createObjectURL(file);
    audio.src = url;
    return () => URL.revokeObjectURL(url);
  };
  if (!open && (state !== "idle" || seconds || file || error)) {
    setState("idle");
    setSeconds(0);
    setFile(null);
    setError("");
  }
  const start = async () => {
    const active = session.current;
    if (!active || active.requesting || recorder.current) return;
    setError("");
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
    rec.onstop = () => {
      if (recorder.current !== rec) return; // cancelled by closing the dialog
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
        ) : state === "done" && file ? (
          <>
            <audio controls ref={preview} aria-label={t("Aufnahme anhören", "Listen to the recording")} />
            <small>{formatTimestamp(seconds)} · {(file.size / 1024 / 1024).toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })} MB</small>
            {transcription ? (
              <label className="voice-option flex-row items-center gap-fixed-8 m-[0] [font-weight:400]">
                <input type="checkbox" checked={toText && !usedUp} disabled={usedUp} onChange={(e) => setToText(e.target.checked)} />
                {t("Gesprochenes als Text einfügen", "Insert the spoken words as text")}
              </label>
            ) : null}
            {usedUp && <small className="voice-quota text-center warn" role="status">{t("Deine Transkriptionsminuten für diesen Monat sind aufgebraucht.", "Your transcription minutes for this month are used up.")}</small>}
            {transcription && summarize !== "hidden" && (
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
            {transcription && actions !== "hidden" && (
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
            {!transcription && (
              <small className="muted">{t("Transkription ist auf diesem Server nicht eingerichtet; die Aufnahme wird als Audio eingefügt.", "Transcription is not set up on this server; the recording is inserted as audio.")}</small>
            )}
            <div className="modal-actions">
              <button type="button" className="button" onClick={() => { setFile(null); setState("idle"); }}>
                <Trash size={16} /> {t("Verwerfen", "Discard")}
              </button>
              <button type="button" className="button primary" onClick={() =>
                  onInsert(file, transcription && toText && !usedUp, transcription && toText && !usedUp && summary && summarize === "ok", transcription && toText && !usedUp && tasks && actions === "ok", seconds)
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
