// The local media of a call (#952): microphone, camera, screen and the
// devices to choose from, and the background blur.
//
// Background blur: where the platform blurs itself (the camera's own
// "backgroundBlur" – Windows Studio Effects, macOS, some Chromebooks) that
// is used. Otherwise a small canvas pass in the page: the frame blurred
// (CanvasRenderingContext2D.filter) with the middle – where a person sits in
// front of a camera – kept sharp behind a soft oval. No model, no download,
// nothing from another origin (the strict CSP allows it as it is); a real
// person segmentation would need a model shipped with Flowplan (a follow-up).
import { CAMERA_QUALITY, SCREEN_QUALITY, type CallMode } from "@/lib/calls/limits";

export type DeviceChoice = { audioinput?: string; videoinput?: string; audiooutput?: string };
export type Device = { id: string; kind: "audioinput" | "videoinput" | "audiooutput"; label: string };

const CHOICE_KEY = "flowplan-call-devices";
export function readDeviceChoice(): DeviceChoice {
  try {
    const value = JSON.parse(localStorage.getItem(CHOICE_KEY) || "{}") as Record<string, unknown>;
    const pick = (k: string) => (typeof value[k] === "string" && (value[k] as string).length < 300 ? (value[k] as string) : undefined);
    return { audioinput: pick("audioinput"), videoinput: pick("videoinput"), audiooutput: pick("audiooutput") };
  } catch {
    return {};
  }
}
export function writeDeviceChoice(choice: DeviceChoice) {
  try {
    localStorage.setItem(CHOICE_KEY, JSON.stringify(choice));
  } catch {}
}

export async function listDevices(): Promise<Device[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all
    .filter((d) => d.kind === "audioinput" || d.kind === "videoinput" || d.kind === "audiooutput")
    .filter((d) => d.deviceId)
    .map((d, i) => ({ id: d.deviceId, kind: d.kind as Device["kind"], label: d.label || `${d.kind} ${i + 1}` }));
}

export function mediaSupported() {
  return typeof RTCPeerConnection !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
}
export const screenSupported = () => typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getDisplayMedia === "function";

export async function microphone(deviceId?: string): Promise<MediaStreamTrack> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  return stream.getAudioTracks()[0];
}
export async function camera(mode: CallMode, deviceId?: string): Promise<MediaStreamTrack> {
  const q = CAMERA_QUALITY[mode] ?? CAMERA_QUALITY.reduced!;
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), width: { ideal: q.width }, height: { ideal: q.height }, frameRate: { ideal: q.frameRate, max: q.frameRate } },
  });
  return stream.getVideoTracks()[0];
}
export async function screen(mode: CallMode): Promise<MediaStreamTrack> {
  const q = SCREEN_QUALITY[mode] ?? SCREEN_QUALITY.reduced!;
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: q.width }, height: { ideal: q.height }, frameRate: { ideal: q.frameRate, max: q.frameRate } }, audio: false });
  const track = stream.getVideoTracks()[0];
  // Text on a shared screen: sharpness over motion.
  if ("contentHint" in track) track.contentHint = "detail";
  return track;
}
// A camera already running follows the call's size.
export async function fitCamera(track: MediaStreamTrack, mode: CallMode) {
  const q = CAMERA_QUALITY[mode];
  if (!q) return;
  try {
    await track.applyConstraints({ width: { ideal: q.width }, height: { ideal: q.height }, frameRate: { ideal: q.frameRate, max: q.frameRate } });
  } catch {}
}

// The platform's own blur, when the camera offers it.
export async function nativeBlur(track: MediaStreamTrack, on: boolean): Promise<boolean> {
  const capabilities = (track.getCapabilities?.() ?? {}) as { backgroundBlur?: boolean[] };
  if (!Array.isArray(capabilities.backgroundBlur) || !capabilities.backgroundBlur.includes(on)) return false;
  try {
    await track.applyConstraints({ backgroundBlur: on } as MediaTrackConstraints);
    return true;
  } catch {
    return false;
  }
}

// The canvas blur: a new track drawn from `source`; stop() ends it (not the source).
export type Blurred = { track: MediaStreamTrack; stop: () => void };
export function canvasBlur(source: MediaStreamTrack, frameRate = 15): Blurred | null {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx || typeof canvas.captureStream !== "function" || !("filter" in ctx)) return null;
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream([source]);
  void video.play().catch(() => {});
  const sharp = document.createElement("canvas");
  const sharpCtx = sharp.getContext("2d")!;
  let stopped = false;
  let timer = 0;
  const draw = () => {
    if (stopped) return;
    const w = video.videoWidth,
      h = video.videoHeight;
    if (w && h) {
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = sharp.width = w;
        canvas.height = sharp.height = h;
      }
      // The whole frame, blurred.
      ctx.filter = `blur(${Math.max(6, Math.round(w / 60))}px)`;
      ctx.drawImage(video, 0, 0, w, h);
      ctx.filter = "none";
      // The middle sharp, fading out at the edge of an oval.
      sharpCtx.globalCompositeOperation = "source-over";
      sharpCtx.clearRect(0, 0, w, h);
      sharpCtx.drawImage(video, 0, 0, w, h);
      sharpCtx.globalCompositeOperation = "destination-in";
      const r = Math.min(w, h) * 0.55;
      const gradient = sharpCtx.createRadialGradient(w / 2, h * 0.55, r * 0.55, w / 2, h * 0.55, r);
      gradient.addColorStop(0, "rgba(0,0,0,1)");
      gradient.addColorStop(1, "rgba(0,0,0,0)");
      sharpCtx.fillStyle = gradient;
      sharpCtx.save();
      sharpCtx.translate(w / 2, h * 0.55);
      sharpCtx.scale(0.8, 1.15);
      sharpCtx.translate(-w / 2, -h * 0.55);
      sharpCtx.fillRect(0, 0, w, h);
      sharpCtx.restore();
      ctx.drawImage(sharp, 0, 0);
    }
    timer = window.setTimeout(draw, 1000 / frameRate);
  };
  draw();
  const track = canvas.captureStream(frameRate).getVideoTracks()[0];
  return {
    track,
    stop: () => {
      stopped = true;
      window.clearTimeout(timer);
      track.stop();
      video.srcObject = null;
    },
  };
}

// Where remote audio plays (a chosen speaker, where the browser can).
export async function playOn(element: HTMLMediaElement, deviceId: string | undefined) {
  const sink = element as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };
  if (!deviceId || typeof sink.setSinkId !== "function") return;
  try {
    await sink.setSinkId(deviceId);
  } catch {}
}
export const outputSelectable = () => typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype;
