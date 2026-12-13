"use client";
// Records a video clip (modules/calls/clips.ts): the camera, the screen, or both –
// the camera as a small picture in the corner of the screen, drawn into
// one video on a canvas. Up to five minutes, with the microphone; then a
// preview, "Neu aufnehmen" and "Verwenden" (the chat's composer attaches
// it, a page inserts it as a clip block). WebM or MP4, whatever the
// browser's MediaRecorder makes (modules/files/clip-media.ts).
import "@/modules/files/ui/clips.css";
import { useCallback, useRef, useState } from "react";
import { ArrowCounterClockwise, Monitor, Record, Stop, VideoCamera } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { CLIP_AUDIO_BITS, CLIP_MAX_SECONDS, CLIP_VIDEO_BITS, clipBaseType, clipFileName, clipTime, compositeSize, pickClipType, pipRect, type ClipSource } from "@/modules/files/clip-media";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";

type Phase = "choose" | "starting" | "recording" | "done";
type Live = { cancelled: boolean; streams: MediaStream[]; timer: number | null; draw: number | null; audio: AudioContext | null };

export type RecordedClip = { file: File; seconds: number; source: ClipSource };

// The tracks of the recording: the picture (the camera, the screen, or the
// two drawn together) and one sound track (the microphone and the screen's
// sound mixed).
async function captureFor(source: ClipSource, live: Live, onScreenEnd: () => void) {
  const media = navigator.mediaDevices;
  const add = (stream: MediaStream) => {
    if (live.cancelled) {
      stream.getTracks().forEach((track) => track.stop());
      throw new DOMException("Recording cancelled", "AbortError");
    }
    live.streams.push(stream);
    return stream;
  };
  const screen = source === "camera" ? null : add(await media.getDisplayMedia({ video: { frameRate: 30 }, audio: true }));
  screen?.getVideoTracks()[0]?.addEventListener("ended", onScreenEnd);
  // The microphone (and, for the camera, the picture): a refused
  // microphone with a screen records without sound from the room.
  let camera: MediaStream | null = null;
  try {
    camera = add(await media.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: source === "screen" ? false : { width: { ideal: 1280 }, height: { ideal: 720 } } }));
  } catch (error) {
    if (live.cancelled || source !== "screen") throw error;
  }
  const sounds = [...(camera?.getAudioTracks() ?? []), ...(screen?.getAudioTracks() ?? [])];
  let sound: MediaStreamTrack[] = sounds.slice(0, 1);
  if (sounds.length > 1) {
    const context = (live.audio = new AudioContext());
    const out = context.createMediaStreamDestination();
    for (const track of sounds) context.createMediaStreamSource(new MediaStream([track])).connect(out);
    sound = add(out.stream).getAudioTracks();
  }
  if (source !== "both") return new MediaStream([...(source === "camera" ? camera!.getVideoTracks() : screen!.getVideoTracks()), ...sound]);
  // Both: the screen fills the frame, the camera in the lower right corner.
  const element = (stream: MediaStream) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    video.play().catch(console.error);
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
  return new MediaStream([...add(canvas.captureStream(30)).getVideoTracks(), ...sound]);
}

export function ClipRecorder({ open, onClose, onUse, useLabel }: { open: boolean; onClose: () => void; onUse: (clip: RecordedClip) => void | Promise<void>; useLabel?: string }) {
  const t = useT();
  const [source, setSource] = useState<ClipSource>("camera");
  const [phase, setPhase] = useState<Phase>("choose");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [clip, setClip] = useState<RecordedClip | null>(null);
  const [busy, setBusy] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const live = useRef<Live | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);

  const release = useCallback(() => {
    const rec = recorder.current;
    recorder.current = null;
    if (rec?.state === "recording") rec.stop();
    const session = live.current;
    live.current = null;
    if (!session) return;
    session.cancelled = true;
    if (session.timer !== null) window.clearInterval(session.timer);
    if (session.draw !== null) window.clearInterval(session.draw);
    for (const s of session.streams) s.getTracks().forEach((track) => track.stop());
    session.audio?.close().catch(console.error);
  }, []);
  const attach = useCallback((node: HTMLDivElement | null) => {
    if (node && open) return release;
  }, [open, release]);

  const reset = () => {
    setStream(null);
    setClip(null);
    setSeconds(0);
    setError("");
    setPhase("choose");
  };
  if (!open && (phase !== "choose" || error)) reset();

  const preview = useCallback((video: HTMLVideoElement | null) => {
    if (video) video.srcObject = stream;
  }, [stream]);
  const playback = useCallback((video: HTMLVideoElement | null) => {
    if (!video || !clip) return;
    const url = URL.createObjectURL(clip.file);
    video.src = url;
    return () => URL.revokeObjectURL(url);
  }, [clip]);

  const stop = () => {
    if (recorder.current?.state === "recording") recorder.current.stop();
  };
  const start = async () => {
    setError("");
    if (!window.isSecureContext) return setError(t("Aufnehmen braucht HTTPS – diese Instanz läuft ohne.", "Recording needs HTTPS – this instance runs without it."));
    const type = globalThis.MediaRecorder === undefined ? "" : pickClipType((x) => MediaRecorder.isTypeSupported(x));
    if (!type || !navigator.mediaDevices?.getUserMedia) return setError(t("Dieser Browser kann keine Videos aufnehmen.", "This browser cannot record video."));
    if (source !== "camera" && !navigator.mediaDevices.getDisplayMedia) return setError(t("Dieser Browser kann den Bildschirm nicht aufnehmen.", "This browser cannot record the screen."));
    setPhase("starting");
    const session: Live = { cancelled: false, streams: [], timer: null, draw: null, audio: null };
    live.current = session;
    let tracks: MediaStream;
    try {
      tracks = await captureFor(source, session, () => {
        if (live.current === session) stop();
      });
      if (session.cancelled) return;
    } catch {
      if (session.cancelled) return;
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
      setStream(null);
      const base = clipBaseType(rec.mimeType || type);
      setClip({ file: new File(chunks, clipFileName(new Date(), base), { type: base }), seconds: length, source });
      setPhase("done");
    };
    recorder.current = rec;
    setStream(tracks);
    rec.start(1000);
    setSeconds(0);
    setPhase("recording");
    session.timer = window.setInterval(() => {
      const passed = Math.floor((Date.now() - began) / 1000);
      setSeconds(passed);
      if (passed >= CLIP_MAX_SECONDS) stop();
    }, 250);
  };
  const use = async () => {
    if (!clip || busy) return;
    setBusy(true);
    try {
      await onUse(clip);
    } finally {
      setBusy(false);
    }
  };
  const sources: { value: ClipSource; label: string; icon: React.ReactNode }[] = [
    { value: "camera", label: t("Kamera", "Camera"), icon: <VideoCamera size={18} /> },
    { value: "screen", label: t("Bildschirm", "Screen"), icon: <Monitor size={18} /> },
    { value: "both", label: t("Beides", "Both"), icon: <span className="clip-both-icon inline-flex items-end" aria-hidden="true"><Monitor size={18} /><VideoCamera size={11} /></span> },
  ];
  return (
    <Modal sheet open={open} onClose={onClose} title={t("Clip aufnehmen", "Record a clip")}>
      <div ref={attach} className="clip-recorder">
        {phase === "done" && clip ? (
          <>
            <video ref={playback} className="clip-preview block w-full max-h-half-screen rounded-fixed-8" controls playsInline aria-label={t("Vorschau des Clips", "Preview of the clip")} />
            <small className="muted">
              {clipTime(clip.seconds)} · {(clip.file.size / 1024 / 1024).toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })} MB
            </small>
            <div className="modal-actions">
              <button type="button" className="button" disabled={busy} onClick={reset}>
                <ArrowCounterClockwise size={16} /> {t("Neu aufnehmen", "Record again")}
              </button>
              <button type="button" className="button primary" disabled={busy} onClick={() => use().catch(console.error)}>
                {useLabel ?? t("Verwenden", "Use")}
              </button>
            </div>
          </>
        ) : phase === "recording" || phase === "starting" ? (
          <>
            <video ref={preview} className="clip-preview block w-full max-h-half-screen rounded-fixed-8 live" autoPlay muted playsInline aria-label={t("Aufnahme läuft", "Recording")} />
            <p className="clip-time flex items-center justify-center gap-fixed-8 m-0 tabular-nums" aria-live="polite">
              <span className="voice-live rounded-full bg-recording" aria-hidden="true" />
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
            <div className="clip-sources display-grid grid-cols-3 gap-fixed-8" role="radiogroup" aria-label={t("Was aufnehmen?", "What to record?")}>
              {sources.map((s) => (
                <button key={s.value} type="button" role="radio" aria-checked={source === s.value} className={`clip-source display-grid justify-items-center gap-fixed-6 p-[theme(--spacing-fixed-14)_theme(--spacing-fixed-8)]${source === s.value ? " selected" : ""}`} onClick={() => setSource(s.value)}>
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
              <button type="button" className="button primary" onClick={() => start().catch(console.error)}>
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
