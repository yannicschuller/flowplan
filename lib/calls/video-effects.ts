// The camera's effects in a call (#952 follow-up): a blurred background or
// a picture behind the person. Pure: which way an effect is drawn on this
// device, the fallbacks, the sizes and the mask's arithmetic – the browser's
// drawing lives in components/calls/effects.ts, the person segmentation
// (MediaPipe, loaded only when an effect is switched on) in
// components/calls/segmenter.ts.
//
// The ways, best first:
//   native   the camera blurs itself (Windows Studio Effects, macOS, some
//            Chromebooks: the track's "backgroundBlur") – blur only;
//   segment  the person cut out by the selfie segmentation model, the
//            background blurred or replaced by a picture;
//   oval     no model (it failed to load): the frame blurred with the middle
//            – where a person sits in front of a camera – kept sharp behind
//            a soft oval. A picture cannot be put behind a person this way:
//            it is blurred instead (and the screen says so);
//   unavailable  the page cannot draw a camera at all (no canvas stream).
// Blurring itself takes the canvas's filter where it has one and otherwise
// (Safari on iPhone and iPad, the app's web view) draws the frame small and
// large again, which blurs as well.

export type BlurStrength = "light" | "strong";
// The pictures that come with Flowplan (public/call-effects/backgrounds/),
// drawn for it (abstract, no photos), and the person's own one ("own", kept
// only on the device).
export const BACKGROUNDS = ["dawn", "forest", "sea", "studio", "night"] as const;
export type Background = (typeof BACKGROUNDS)[number] | "own";
export type VideoEffect = { kind: "none" } | { kind: "blur"; strength: BlurStrength } | { kind: "image"; image: Background };
export const NO_EFFECT: VideoEffect = { kind: "none" };
export const DEFAULT_BLUR: VideoEffect = { kind: "blur", strength: "light" };

export type EffectPipeline = "none" | "native" | "segment" | "oval" | "unavailable";
export type Segmentation = "unknown" | "loading" | "ready" | "failed";
export type EffectSupport = {
  // A canvas whose frames become a track (captureStream).
  canvas: boolean;
  // The camera blurs itself.
  native: boolean;
  segmentation: Segmentation;
};

export const needsSegmentation = (effect: VideoEffect) => effect.kind !== "none";

// How an effect is drawn here. While the model loads, the oval stands in.
export function choosePipeline(effect: VideoEffect, support: EffectSupport): EffectPipeline {
  if (effect.kind === "none") return "none";
  if (effect.kind === "blur" && support.native) return "native";
  if (!support.canvas) return "unavailable";
  return support.segmentation === "ready" ? "segment" : "oval";
}

// What the screen says about it: nothing, "a simpler blur" (the model did
// not load; a picture became a blur) or "not possible here".
export type EffectNotice = "simple" | "unavailable" | null;
export function effectNotice(effect: VideoEffect, pipeline: EffectPipeline, segmentation: Segmentation): EffectNotice {
  if (effect.kind === "none") return null;
  if (pipeline === "unavailable") return "unavailable";
  if (pipeline === "oval" && segmentation === "failed") return "simple";
  return null;
}

// The blur: its radius in pixels for a frame `width` wide (the canvas's
// filter), and – without a filter – how much smaller the frame is drawn
// before it is drawn large again.
export function blurRadius(width: number, strength: BlurStrength) {
  return Math.max(strength === "strong" ? 10 : 5, Math.round(width / (strength === "strong" ? 30 : 60)));
}
export function blurScale(strength: BlurStrength) {
  return strength === "strong" ? 1 / 24 : 1 / 12;
}

// The blur with the canvas's filter is drawn this many times smaller and
// then large again: a blurred picture loses nothing by it, and the filter's
// cost grows with the area and the radius (without a graphics chip, 1280
// pixels wide took most of a frame's time).
export const BLUR_DOWNSCALE = 4;

// The size the effects draw at: the camera's, capped – a phone draws less
// (CPU and battery), the frame rate is modest everywhere. `limit`: a
// narrower cap where drawing proved too slow (slowFrames).
export function effectSize(width: number, height: number, phone: boolean, limit = Infinity) {
  const max = Math.min(phone ? 640 : 1280, limit);
  if (!width || !height) return { width: 0, height: 0 };
  const scale = Math.min(1, max / width);
  // Even sizes: some encoders want them.
  return { width: Math.max(2, Math.round((width * scale) / 2) * 2), height: Math.max(2, Math.round((height * scale) / 2) * 2) };
}
export const effectFrameRate = (phone: boolean) => (phone ? 12 : 15);

// The page's main thread is shared with everything else the person does
// (typing, clicking, the call itself): drawing and segmenting the frames
// runs there, and on a device without graphics acceleration or with a slow
// CPU one frame can take longer than its slot. Then the ticks would follow
// each other without a pause and the page would stop answering. So:
//   - a frame is drawn only once at least as long has passed since the
//     last one started as twice what that one took (the page is busy
//     drawing at most about half the time), and never sooner than half a
//     slot (ticks that queued up are skipped);
//   - when the typical frame (the median of the last FRAME_SAMPLES) takes
//     more than DRAW_SHARE of a slot, the frames are drawn smaller, a step
//     at a time, down to MIN_EFFECT_WIDTH.
export function frameDue(sinceLastStart: number, lastDuration: number, frameRate: number) {
  return sinceLastStart >= Math.max(500 / frameRate, 2 * lastDuration);
}
export const DRAW_SHARE = 0.4;
export const FRAME_SAMPLES = 10;
export const MIN_EFFECT_WIDTH = 320;
export function slowFrames(durations: readonly number[], frameRate: number) {
  if (durations.length < FRAME_SAMPLES) return false;
  const sorted = durations.slice(-FRAME_SAMPLES).sort((a, b) => a - b);
  return sorted[FRAME_SAMPLES >> 1] > (DRAW_SHARE * 1000) / frameRate;
}
// The next smaller width to draw at (about half the area), or null at the smallest.
export function smallerEffectWidth(width: number) {
  if (width <= MIN_EFFECT_WIDTH) return null;
  return Math.max(MIN_EFFECT_WIDTH, Math.round((width * 0.75) / 2) * 2);
}
// The model's input (selfie_segmenter_landscape: 256 × 144).
export const MASK_WIDTH = 256;
export const MASK_HEIGHT = 144;

// Which of the model's confidence masks is the person: by its label where
// the model names them, else the last one (one mask: it is the person's;
// two: background, then person).
export function personMaskIndex(labels: readonly string[], count: number) {
  const named = labels.findIndex((l) => /person|selfie|foreground|human/i.test(l));
  if (named >= 0 && named < count) return named;
  return Math.max(0, count - 1);
}

// The person's confidence (0…1 per pixel) as the alpha of a mask image:
// smoothed with the previous frame's against flicker (`previous` is
// updated), edges sharpened a little (a smooth step between `low` and
// `high`). `out` holds RGBA, 4 values per pixel.
export function maskToAlpha(confidence: Float32Array, previous: Float32Array, out: Uint8ClampedArray, low = 0.25, high = 0.75, keep = 0.35) {
  const n = Math.min(confidence.length, previous.length, out.length >> 2);
  const span = high - low;
  for (let i = 0; i < n; i++) {
    const c = confidence[i];
    const v = previous[i] * keep + (Number.isFinite(c) ? c : 0) * (1 - keep);
    previous[i] = v;
    const x = v <= low ? 0 : v >= high ? 1 : (v - low) / span;
    const j = i << 2;
    out[j] = out[j + 1] = out[j + 2] = 0;
    out[j + 3] = Math.round(x * x * (3 - 2 * x) * 255);
  }
}

// A picture drawn to cover a frame (cut at the sides or top and bottom).
export function coverRect(imageWidth: number, imageHeight: number, width: number, height: number) {
  if (!imageWidth || !imageHeight) return { x: 0, y: 0, width, height };
  const scale = Math.max(width / imageWidth, height / imageHeight);
  const w = imageWidth * scale,
    h = imageHeight * scale;
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
}

// The person's choice as stored on the device (localStorage), checked.
export function parseEffect(value: unknown): VideoEffect {
  if (!value || typeof value !== "object") return NO_EFFECT;
  const v = value as Record<string, unknown>;
  if (v.kind === "blur") return { kind: "blur", strength: v.strength === "strong" ? "strong" : "light" };
  if (v.kind === "image" && typeof v.image === "string" && (v.image === "own" || (BACKGROUNDS as readonly string[]).includes(v.image))) return { kind: "image", image: v.image as Background };
  return NO_EFFECT;
}
export const sameEffect = (a: VideoEffect, b: VideoEffect) => JSON.stringify(a) === JSON.stringify(b);
