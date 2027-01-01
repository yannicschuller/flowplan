"use client";
// Records a video clip (lib/clips.ts): the camera, the screen, or both –
// the camera as a small picture in the corner of the screen, drawn into
// one video on a canvas. Up to five minutes, with the microphone; then a
// preview, "Neu aufnehmen" and "Verwenden" (the chat's composer attaches
// it, a page inserts it as a clip block). WebM or MP4, whatever the
// browser's MediaRecorder makes (lib/clip-media.ts).
import "@/app/clips.css";
import { useEffect, useRef, useState } from "react";
import { ArrowCounterClockwise, Monitor, Record, Stop, VideoCamera } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { CLIP_AUDIO_BITS, CLIP_MAX_SECONDS, CLIP_VIDEO_BITS, clipBaseType, clipFileName, clipTime, compositeSize, pickClipType, pipRect, type ClipSource } from "@/lib/clip-media";
import { useT } from "./i18n";
import { confirmDiscard } from "./confirm-dialog";
import { choiceKeys, tabStop } from "./choice-keys";
import { Modal } from "./ui";
import { useAnnounced } from "./focus-after";

type Phase = "choose" | "starting" | "recording" | "done";
// What one recording holds open. `over`: released, also while the browser still
// asked for the camera – what it grants after that is switched off at once.
type Live = { streams: MediaStream[]; timer: number | null; draw: number | null; audio: AudioContext | null; over: boolean };
const newLive = (): Live => ({ streams: [], timer: null, draw: null, audio: null, over: false });
const switchOff = (s: MediaStream) => s.getTracks().forEach((track) => track.stop());

export type RecordedClip = { file: File; seconds: number; source: ClipSource };

// The tracks of the recording: the picture (the camera, the screen, or the
// two drawn together) and one sound track (the microphone and the screen's
// sound mixed).
async function captureFor(source: ClipSource, live: Live, onScreenEnd: () => void) {
  const media = navigator.mediaDevices;
  const add = (s: MediaStream) => {
    if (live.over) {
      switchOff(s);
      throw new Error("closed");
    }
    live.streams.push(s);
    return s;
  };
  const screen = source === "camera" ? null : add(await media.getDisplayMedia({ video: { frameRate: 30 }, audio: true }));
  screen?.getVideoTracks()[0]?.addEventListener("ended", onScreenEnd);
  // The microphone (and, for the camera, the picture): a refused
  // microphone with a screen records without sound from the room.
  let camera: MediaStream | null = null;
  try {
    camera = add(await media.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: source === "screen" ? false : { width: { ideal: 1280 }, height: { ideal: 720 } } }));
  } catch (error) {
    if (source !== "screen" || live.over) throw error;
  }
  const sounds = [...(camera?.getAudioTracks() ?? []), ...(screen?.getAudioTracks() ?? [])];
  let sound: MediaStreamTrack[] = sounds.slice(0, 1);
  if (sounds.length > 1) {
    const context = (live.audio = new AudioContext());
    const out = context.createMediaStreamDestination();
    for (const track of sounds) context.createMediaStreamSource(new MediaStream([track])).connect(out);
    sound = out.stream.getAudioTracks();
  }
  if (source !== "both") return new MediaStream([...(source === "camera" ? camera!.getVideoTracks() : screen!.getVideoTracks()), ...sound]);
  // Both: the screen fills the frame, the camera in the lower right corner.
  const element = (stream: MediaStream) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    void video.play().catch(() => {});
    return video;
  };
  const screenVideo = element(new MediaStream(screen!.getVideoTracks()));
  const cameraVideo = camera?.getVideoTracks().length ? element(new MediaStream(camera.getVideoTracks())) : null;
  const settings = screen!.getVideoTracks()[0]?.getSettings() ?? {};
  const size = compositeSize({ width: settings.width ?? 0, height: settings.height ?? 0 });
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const g = canvas.getContext("2d")!;
  // A timer rather than animation frames: those pause while the tab is
  // hidden – and the screen being recorded is often another one.
  live.draw = window.setInterval(() => {
    if (screenVideo.videoWidth && (screenVideo.videoWidth !== canvas.width || screenVideo.videoHeight !== canvas.height)) {
      const next = compositeSize({ width: screenVideo.videoWidth, height: screenVideo.videoHeight });
      if (next.width !== canvas.width || next.height !== canvas.height) {
        canvas.width = next.width;
        canvas.height = next.height;
      }
    }
    g.fillStyle = "#000";
    g.fillRect(0, 0, canvas.width, canvas.height);
    if (screenVideo.readyState >= 2) g.drawImage(screenVideo, 0, 0, canvas.width, canvas.height);
    if (cameraVideo && cameraVideo.readyState >= 2) {
      const r = pipRect(canvas, { width: cameraVideo.videoWidth, height: cameraVideo.videoHeight });
      g.drawImage(cameraVideo, r.x, r.y, r.width, r.height);
      g.strokeStyle = "rgba(255,255,255,0.85)";
      g.lineWidth = Math.max(2, Math.round(canvas.width / 480));
      g.strokeRect(r.x, r.y, r.width, r.height);
    }
  }, 1000 / 30);
  return new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...sound]);
}

// `aside`: the page shows the upload itself, so the dialog makes way for it.
export function ClipRecorder({ open, onClose, onUse, useLabel, aside = false }: { open: boolean; onClose: () => void; onUse: (clip: RecordedClip) => void | Promise<void>; useLabel?: string; aside?: boolean }) {
  const t = useT();
  const [source, setSource] = useState<ClipSource>("camera");
  const [phase, setPhase] = useState<Phase>("choose");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [clip, setClip] = useState<RecordedClip | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  // Out of the way while the clip is used; it comes back when that failed.
  const [away, setAway] = useState(false);
  const preview = useRef<HTMLVideoElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const live = useRef<Live>(newLive());
  const [stream, setStream] = useState<MediaStream | null>(null);

  const release = () => {
    const l = live.current;
    l.over = true;
    if (l.timer !== null) window.clearInterval(l.timer);
    if (l.draw !== null) window.clearInterval(l.draw);
    l.streams.forEach(switchOff);
    void l.audio?.close().catch(() => {});
    live.current = newLive();
    setStream(null);
  };
  const reset = () => {
    // Detached first: its onstop must not bring back a discarded recording.
    const rec = recorder.current;
    recorder.current = null;
    if (rec?.state === "recording") rec.stop();
    release();
    setClip(null);
    setSeconds(0);
    setError("");
    setPhase("choose");
  };
  useEffect(() => {
    if (!open) reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on closing
  }, [open]);
  useEffect(() => () => release(), []);
  useEffect(() => {
    if (preview.current) preview.current.srcObject = stream;
  }, [stream]);
  useEffect(() => {
    if (!clip) return setUrl("");
    const next = URL.createObjectURL(clip.file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [clip]);

  const stop = () => {
    if (recorder.current?.state === "recording") recorder.current.stop();
  };
  const start = async () => {
    setError("");
    if (!window.isSecureContext) return setError(t("Aufnehmen braucht HTTPS – diese Instanz läuft ohne.", "Recording needs HTTPS – this instance runs without it."));
    const type = typeof MediaRecorder === "undefined" ? "" : pickClipType((x) => MediaRecorder.isTypeSupported(x));
    if (!type || !navigator.mediaDevices?.getUserMedia) return setError(t("Dieser Browser kann keine Videos aufnehmen.", "This browser cannot record video."));
    if (source !== "camera" && !navigator.mediaDevices.getDisplayMedia) return setError(t("Dieser Browser kann den Bildschirm nicht aufnehmen.", "This browser cannot record the screen."));
    setPhase("starting");
    const mine = live.current;
    let tracks: MediaStream;
    try {
      tracks = await captureFor(source, mine, stop);
    } catch {
      // Closed meanwhile: nothing to say, and a new attempt may be running.
      if (mine.over) return;
      release();
      setPhase("choose");
      return setError(
        source === "camera"
          ? t("Kein Zugriff auf Kamera und Mikrofon. Erlaube sie in den Browser-Einstellungen.", "No access to the camera and microphone. Allow them in the browser settings.")
          : t("Die Bildschirmfreigabe wurde abgebrochen oder nicht erlaubt.", "Screen sharing was cancelled or not allowed."),
      );
    }
    const chunks: Blob[] = [];
    const rec = new MediaRecorder(tracks, { mimeType: type, videoBitsPerSecond: CLIP_VIDEO_BITS, audioBitsPerSecond: CLIP_AUDIO_BITS });
    const began = Date.now();
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      if (recorder.current !== rec) return;
      recorder.current = null;
      const length = Math.min(CLIP_MAX_SECONDS, Math.round((Date.now() - began) / 1000));
      release();
      const base = clipBaseType(rec.mimeType || type);
      setClip({ file: new File(chunks, clipFileName(new Date(), base), { type: base }), seconds: length, source });
      setPhase("done");
    };
    recorder.current = rec;
    setStream(tracks);
    rec.start(1000);
    setSeconds(0);
    setPhase("recording");
    live.current.timer = window.setInterval(() => {
      const passed = Math.floor((Date.now() - began) / 1000);
      setSeconds(passed);
      if (passed >= CLIP_MAX_SECONDS) stop();
    }, 250);
  };
  const use = async () => {
    if (!clip || busy) return;
    setBusy(true);
    setAway(aside);
    try {
      await onUse(clip);
    } finally {
      setBusy(false);
      setAway(false);
    }
  };
  const discardText = t("Aufnahme verwerfen?", "Discard the recording?");
  const again = async () => {
    if (await confirmDiscard(discardText)) reset();
  };
  const sources: { value: ClipSource; label: string; icon: React.ReactNode }[] = [
    { value: "camera", label: t("Kamera", "Camera"), icon: <VideoCamera size={18} /> },
    { value: "screen", label: t("Bildschirm", "Screen"), icon: <Monitor size={18} /> },
    { value: "both", label: t("Beides", "Both"), icon: <span className="clip-both-icon" aria-hidden="true"><Monitor size={18} /><VideoCamera size={11} /></span> },
  ];
  const body = useRef<HTMLDivElement>(null);
  // Only the phase is said, never the running time.
  useAnnounced(phase === "recording" ? t("Aufnahme läuft", "Recording||running") : phase === "done" ? t("Aufnahme beendet", "Recording finished") : "", body);
  return (
    <Modal sheet open={open && !away} onClose={busy ? () => setAway(true) : onClose} dirty={!busy && (phase === "recording" || phase === "done")} discardText={discardText} title={t("Clip aufnehmen", "Record a clip")} className="clip-recorder-dialog">
      <div className="clip-recorder" ref={body}>
        {phase === "done" && clip ? (
          <>
            {url && <video className="clip-preview" controls playsInline src={url} aria-label={t("Vorschau des Clips", "Preview of the clip")} />}
            <small className="muted">
              {clipTime(clip.seconds)} · {(clip.file.size / 1024 / 1024).toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })} MB
            </small>
            <div className="modal-actions">
              <button type="button" className="button" disabled={busy} onClick={() => void again()}>
                <ArrowCounterClockwise size={16} /> {t("Neu aufnehmen", "Record again")}
              </button>
              <button type="button" className="button primary" disabled={busy} onClick={() => void use()}>
                {useLabel ?? t("Verwenden", "Use")}
              </button>
            </div>
          </>
        ) : phase === "recording" || phase === "starting" ? (
          <>
            <video ref={preview} className="clip-preview live" autoPlay muted playsInline aria-label={t("Aufnahme läuft", "Recording||running")} />
            <p className="clip-time" role="timer">
              <span className="voice-live" aria-hidden="true" />
              <strong>{clipTime(seconds)}</strong>
              <span className="muted"> / {clipTime(CLIP_MAX_SECONDS)}</span>
            </p>
            <div className="modal-actions">
              <button type="button" className="button primary" disabled={phase !== "recording"} onClick={stop}>
                <Stop size={16} weight="fill" /> {t("Aufnahme beenden", "Stop recording")}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="clip-sources" role="radiogroup" aria-label={t("Was aufnehmen?", "What to record?")} onKeyDown={choiceKeys}>
              {sources.map((s, i) => (
                <button key={s.value} type="button" role="radio" aria-checked={source === s.value} tabIndex={tabStop(i, sources.findIndex((x) => x.value === source))} className={`clip-source${source === s.value ? " selected" : ""}`} onClick={() => setSource(s.value)}>
                  {s.icon}
                  <span>{s.label}</span>
                </button>
              ))}
            </div>
            <small className="muted">
              {source === "both"
                ? t("Dein Bildschirm mit dir in der Ecke – höchstens fünf Minuten.", "Your screen with you in the corner – at most five minutes.")
                : t("Höchstens fünf Minuten, mit Ton vom Mikrofon.", "At most five minutes, with sound from the microphone.")}
            </small>
            <div className="modal-actions">
              <button type="button" className="button primary" onClick={() => void start()}>
                <Record size={16} weight="fill" /> {t("Aufnahme starten", "Start recording")}
              </button>
            </div>
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
