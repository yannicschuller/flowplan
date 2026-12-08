// Recording a video clip in the browser (lib/clips.ts): which format the
// MediaRecorder makes, the file's name, where the camera sits over the
// screen ("both") and the player's speeds. Pure (tests/clips.test.ts) – the
// recorder (components/clip-recorder.tsx) and the player
// (components/clip-player.tsx) use it.
import { CLIP_MAX_SECONDS, type ClipSource } from "./clips-shared";

export { CLIP_MAX_SECONDS };
export type { ClipSource };

// WebM where the browser makes it (Chrome, Firefox, Edge), MP4 otherwise
// (Safari). "" when the browser cannot record video at all.
const TYPES = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4;codecs=avc1,mp4a", "video/mp4"];
export function pickClipType(supported: (type: string) => boolean) {
  for (const type of TYPES)
    try {
      if (supported(type)) return type;
    } catch {}
  return "";
}
export const clipExtension = (type: string) => (type.toLowerCase().startsWith("video/mp4") ? "mp4" : "webm");
export const clipBaseType = (type: string) => type.split(";")[0].trim() || "video/webm";

// "Clip 2026-12-07 14-05.webm"
export function clipFileName(at: Date, type: string) {
  const two = (n: number) => String(n).padStart(2, "0");
  return `Clip ${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}-${two(at.getMinutes())}.${clipExtension(type)}`;
}

// About 1.2 Mbit/s for the picture: five minutes stay near 45 MB.
export const CLIP_VIDEO_BITS = 1_200_000;
export const CLIP_AUDIO_BITS = 64_000;

// "Beides": the screen fills the frame, the camera sits in the lower right
// corner – a quarter of the width, its own aspect kept, a margin of 2 %.
export function pipRect(frame: { width: number; height: number }, camera: { width: number; height: number }) {
  const width = Math.round(frame.width / 4);
  const ratio = camera.width > 0 && camera.height > 0 ? camera.height / camera.width : 3 / 4;
  const height = Math.round(width * ratio);
  const margin = Math.round(Math.min(frame.width, frame.height) * 0.02);
  return { x: frame.width - width - margin, y: frame.height - height - margin, width, height };
}
// The composite's size: the screen's, at most 1920 wide (even numbers –
// encoders want them).
export function compositeSize(screen: { width: number; height: number }) {
  const w = screen.width > 0 ? screen.width : 1280;
  const h = screen.height > 0 ? screen.height : 720;
  const scale = Math.min(1, 1920 / w);
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return { width: even(w * scale), height: even(h * scale) };
}

// The player's speeds (1× to 2×).
export const CLIP_SPEEDS = [1, 1.25, 1.5, 2] as const;

// "m:ss" of the recording's time, and the time left.
export function clipTime(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
export const clipLeft = (seconds: number) => Math.max(0, CLIP_MAX_SECONDS - seconds);
