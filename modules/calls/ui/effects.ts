// The camera's effects in a call, drawn in the page (modules/calls/
// video-effects.ts says which way and why): a canvas that draws the camera
// with its background blurred or replaced and whose frames are the track
// that is sent. One track for as long as the camera runs: switching the
// effect, or the model becoming ready, changes what is drawn, not the track.
//
// The person segmentation (modules/calls/ui/segmenter.ts, MediaPipe) is
// loaded once per tab, only when an effect is switched on; until it is
// ready – and for good where it cannot load – the oval stands in. Modest
// work: at most 15 frames a second (12 on phones), the frame drawn at most
// 1280 px wide (640 on phones), the model at 256 × 144 – and where that is
// still too much for the device, fewer and smaller frames (frameDue,
// slowFrames in modules/calls/video-effects.ts), so the page keeps answering.
import { z } from "zod";
import {
  BLUR_DOWNSCALE,
  blurRadius,
  blurScale,
  choosePipeline,
  coverRect,
  effectFrameRate,
  effectSize,
  FRAME_SAMPLES,
  frameDue,
  maskToAlpha,
  MASK_HEIGHT,
  MASK_WIDTH,
  needsSegmentation,
  slowFrames,
  smallerEffectWidth,
  type BlurStrength,
  type EffectPipeline,
  type Segmentation,
  type VideoEffect,
} from "@/modules/calls/video-effects";
import type { Segmenter } from "./segmenter";

export const BACKGROUND_URL = (id: string) => `/call-effects/backgrounds/${id}.svg`;

let segmenterLoad: Promise<Segmenter | null> | null = null;
let segmentation: Segmentation = "unknown";
export const segmentationState = () => segmentation;
const LOAD_TIMEOUT_MS = 45_000;
function loadSegmenter(): Promise<Segmenter | null> {
  if (!segmenterLoad) {
    segmentation = "loading";
    const load = import("./segmenter").then((m) => m.createSegmenter());
    const expired = new Error("Segmentation: timeout");
    let timer = 0;
    const timeout = new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(expired), LOAD_TIMEOUT_MS);
    });
    segmenterLoad = Promise.race([load, timeout]).then(
      (s) => {
        window.clearTimeout(timer);
        segmentation = "ready";
        return s;
      },
      (error) => {
        window.clearTimeout(timer);
        // A load that lost the race is closed when it finishes after all.
        if (error === expired) load.then((s) => s.close()).catch(() => console.warn("Call effects late model unavailable"));
        segmentation = "failed";
        console.warn("Call effects: the person segmentation did not load", error instanceof Error ? error.message : error);
        return null;
      },
    );
  }
  return segmenterLoad;
}
// The call ended: the model's memory goes (it loads again with the next effect).
export function releaseSegmenter() {
  const load = segmenterLoad;
  segmenterLoad = null;
  if (segmentation === "ready" || segmentation === "loading") segmentation = "unknown";
  load?.then((s) => s?.close()).catch(() => console.warn("Call effects cleanup failed"));
}

// Whether this browser can draw a camera into a track at all.
export function canvasEffectsSupported() {
  if (globalThis.document === undefined) return false;
  const canvas = document.createElement("canvas");
  return z.util.getParsedType(canvas.captureStream) === "function" && !!canvas.getContext("2d");
}
// The canvas's own blur (missing in Safari on iPhone and iPad and the app's web view).
function filterWorks(ctx: CanvasRenderingContext2D) {
  if (!("filter" in ctx)) return false;
  try {
    ctx.filter = "blur(2px)";
    const ok = ctx.filter === "blur(2px)";
    ctx.filter = "none";
    return ok;
  } catch {
    return false;
  }
}
// The frame clock. A hidden tab's timers run once a second at most – the
// others would see the camera stutter while this person looks at another
// tab –, a worker's do not: it ticks (a blob: worker, which worker-src
// allows), the page draws. Without workers: the page's own timer. Either
// way a slow frame is followed by a pause at least as long (frameDue): the
// ticks that queued up meanwhile are skipped.
type Clock = { stop: () => void };
function clock(frameRate: number, tick: () => void): Clock {
  const every = 1000 / frameRate;
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${Math.round(every)});`], { type: "text/javascript" }));
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    let lastStart = -Infinity;
    let lastDuration = 0;
    worker.onmessage = () => {
      const now = performance.now();
      if (!frameDue(now - lastStart, lastDuration, frameRate)) return;
      lastStart = now;
      tick();
      lastDuration = performance.now() - now;
    };
    return { stop: () => worker.terminate() };
  } catch {
    let timer = 0;
    let stopped = false;
    const run = () => {
      if (stopped) return;
      const started = performance.now();
      tick();
      const took = performance.now() - started;
      timer = window.setTimeout(run, Math.max(every - took, took));
    };
    timer = window.setTimeout(run, 0);
    return {
      stop: () => {
        stopped = true;
        window.clearTimeout(timer);
      },
    };
  }
}
const isPhone = () => z.util.getParsedType(globalThis.matchMedia) === "function" && matchMedia("(pointer: coarse)").matches;

function canvas(width = 0, height = 0) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

export type EffectRenderer = {
  track: MediaStreamTrack;
  source: MediaStreamTrack;
  pipeline: () => EffectPipeline;
  // `reload`: the picture changed under the same name (a new own picture).
  setEffect: (effect: VideoEffect, reload?: boolean) => void;
  stop: () => void;
};
export type EffectOptions = {
  // The way it is drawn changed (the model got ready, or failed).
  onPipeline?: (pipeline: EffectPipeline) => void;
  // The person's own picture (kept on the device).
  ownImage?: () => Promise<Blob | null>;
  // Tests: the way the filter-less blur is drawn even where a filter exists.
  noFilter?: boolean;
};

export function startEffects(source: MediaStreamTrack, initial: VideoEffect, options: EffectOptions = {}): EffectRenderer | null {
  if (!canvasEffectsSupported()) return null;
  const out = canvas();
  const ctx = out.getContext("2d")!;
  const useFilter = !options.noFilter && filterWorks(ctx);
  const phone = isPhone();
  const frameRate = effectFrameRate(phone);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream([source]);
  video.play().catch(() => console.warn("Call camera playback unavailable"));

  // The model's input and its mask, the person cut out, the blur's helpers,
  // the background picture at the frame's size.
  const small = canvas(MASK_WIDTH, MASK_HEIGHT);
  const smallCtx = small.getContext("2d", { willReadFrequently: false })!;
  const mask = canvas(MASK_WIDTH, MASK_HEIGHT);
  const maskCtx = mask.getContext("2d")!;
  const maskImage = maskCtx.createImageData(MASK_WIDTH, MASK_HEIGHT);
  const previous = new Float32Array(MASK_WIDTH * MASK_HEIGHT);
  let hasMask = false;
  const person = canvas();
  const personCtx = person.getContext("2d")!;
  const sharp = canvas();
  const sharpCtx = sharp.getContext("2d")!;
  const mid = canvas();
  const midCtx = mid.getContext("2d")!;
  const tiny = canvas();
  const tinyCtx = tiny.getContext("2d")!;
  const backdrop = canvas();
  const backdropCtx = backdrop.getContext("2d")!;

  let effect = initial;
  let segmenter: Segmenter | null = null;
  let picture: { key: string; image: CanvasImageSource & { width: number; height: number }; close?: () => void } | null = null;
  let pictureDrawn = "";
  let current: EffectPipeline | null = null;
  let reported = "";
  let stopped = false;
  let ticking: Clock | null = null;
  // How long the last frames took to draw, and the narrower width they are
  // drawn at since that was too long for this device.
  const durations: number[] = [];
  let limit = Infinity;

  const wantModel = () => {
    if (!needsSegmentation(effect) || segmenter || segmentation === "failed") return;
    loadSegmenter()
      .then((s) => {
        if (!stopped && s) segmenter = s;
      })
      .catch(() => console.warn("Call effects model unavailable"));
  };
  const wantPicture = () => {
    if (effect.kind !== "image") return;
    const key = effect.image;
    if (picture?.key === key) return;
    const load = async () => {
      if (key === "own") {
        const blob = await options.ownImage?.();
        if (!blob) return null;
        const bitmap = await createImageBitmap(blob);
        return { key, image: bitmap, close: () => bitmap.close() };
      }
      const img = new Image();
      img.src = BACKGROUND_URL(key);
      await img.decode();
      return { key, image: img };
    };
    load()
      .then((loaded) => {
        if (stopped || effect.kind !== "image" || effect.image !== key) return loaded?.close?.();
        picture?.close?.();
        picture = loaded;
        pictureDrawn = "";
      })
      .catch(() => console.warn("Call background image unavailable"));
  };

  // The frame blurred into `target` (w × h).
  const blurred = (target: CanvasRenderingContext2D, w: number, h: number, strength: BlurStrength) => {
    const mw = Math.max(8, Math.round(w / BLUR_DOWNSCALE)),
      mh = Math.max(8, Math.round(h / BLUR_DOWNSCALE));
    if (useFilter) {
      // Blurred small, drawn large (BLUR_DOWNSCALE).
      if (mid.width !== mw || mid.height !== mh) {
        mid.width = mw;
        mid.height = mh;
      }
      const r = Math.max(1, Math.round((blurRadius(w, strength) * mw) / w));
      midCtx.filter = `blur(${r}px)`;
      // Past the edges: the blur would fade them into transparency.
      midCtx.drawImage(video, -r, -r, mw + 2 * r, mh + 2 * r);
      midCtx.filter = "none";
      target.imageSmoothingEnabled = true;
      target.drawImage(mid, 0, 0, w, h);
      return;
    }
    // Without a filter: small, smaller, and large again (smoothing blurs).
    const tw = Math.max(4, Math.round(w * blurScale(strength))),
      th = Math.max(4, Math.round(h * blurScale(strength)));
    if (mid.width !== mw || mid.height !== mh) {
      mid.width = mw;
      mid.height = mh;
    }
    if (tiny.width !== tw || tiny.height !== th) {
      tiny.width = tw;
      tiny.height = th;
    }
    for (const c of [midCtx, tinyCtx, target]) {
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = "high";
    }
    midCtx.drawImage(video, 0, 0, mw, mh);
    tinyCtx.drawImage(mid, 0, 0, tw, th);
    midCtx.clearRect(0, 0, mw, mh);
    midCtx.drawImage(tiny, 0, 0, mw, mh);
    target.drawImage(mid, 0, 0, w, h);
  };

  // No model: the middle sharp behind a soft oval.
  const oval = (w: number, h: number) => {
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
    sharpCtx.globalCompositeOperation = "source-over";
    ctx.drawImage(sharp, 0, 0);
  };

  const draw = () => {
    if (stopped) return;
    const started = performance.now();
    try {
      const { width: w, height: h } = effectSize(video.videoWidth, video.videoHeight, phone, limit);
      if (w && h) {
        if (out.width !== w || out.height !== h) {
          out.width = person.width = sharp.width = backdrop.width = w;
          out.height = person.height = sharp.height = backdrop.height = h;
          pictureDrawn = "";
        }
        const pipeline = choosePipeline(effect, { canvas: true, native: false, segmentation: segmenter ? "ready" : segmentation === "ready" ? "loading" : segmentation });
        // Said again when the model fails while the oval stands in.
        const said = `${pipeline}:${segmentation === "failed"}`;
        if (said !== reported) {
          current = pipeline;
          reported = said;
          durations.length = 0;
          options.onPipeline?.(pipeline);
        }
        const strength: BlurStrength = effect.kind === "blur" ? effect.strength : "strong";
        if (pipeline === "segment" && segmenter) {
          smallCtx.drawImage(video, 0, 0, MASK_WIDTH, MASK_HEIGHT);
          let confidence: Float32Array | null = null;
          try {
            confidence = segmenter.segment(small, performance.now());
          } catch (error) {
            // The model broke down: the oval from now on, for this tab.
            console.warn("Call effects: segmentation failed", error instanceof Error ? error.message : error);
            segmentation = "failed";
            segmenter = null;
          }
          if (confidence) {
            maskToAlpha(confidence, previous, maskImage.data);
            maskCtx.putImageData(maskImage, 0, 0);
            hasMask = true;
          }
        }
        if (pipeline === "segment" && hasMask) {
          // The background: the picture, or the frame blurred.
          if (effect.kind === "image" && picture) {
            if (pictureDrawn !== `${picture.key}:${w}x${h}`) {
              const r = coverRect(picture.image.width, picture.image.height, w, h);
              backdropCtx.clearRect(0, 0, w, h);
              backdropCtx.drawImage(picture.image, r.x, r.y, r.width, r.height);
              pictureDrawn = `${picture.key}:${w}x${h}`;
            }
            ctx.drawImage(backdrop, 0, 0);
          } else blurred(ctx, w, h, strength);
          // The person over it: the mask, large and soft, filled with the frame.
          personCtx.globalCompositeOperation = "source-over";
          personCtx.clearRect(0, 0, w, h);
          personCtx.imageSmoothingEnabled = true;
          personCtx.imageSmoothingQuality = "high";
          personCtx.drawImage(mask, 0, 0, w, h);
          personCtx.globalCompositeOperation = "source-in";
          personCtx.drawImage(video, 0, 0, w, h);
          personCtx.globalCompositeOperation = "source-over";
          ctx.drawImage(person, 0, 0);
        } else if (pipeline !== "none") {
          blurred(ctx, w, h, strength);
          oval(w, h);
        } else ctx.drawImage(video, 0, 0, w, h);
        // Too slow for this device: smaller from the next frame on.
        durations.push(performance.now() - started);
        if (durations.length > FRAME_SAMPLES) durations.shift();
        if (slowFrames(durations, frameRate)) {
          durations.length = 0;
          limit = smallerEffectWidth(w) ?? limit;
        }
      }
    } catch (error) {
      console.warn("Call effects", error instanceof Error ? error.message : error);
    }
  };

  wantModel();
  wantPicture();
  draw();
  ticking = clock(frameRate, draw);
  const track = out.captureStream(frameRate).getVideoTracks()[0];
  // The camera stopped from outside (unplugged): so does the drawn track.
  source.addEventListener("ended", () => stop());
  function stop() {
    if (stopped) return;
    stopped = true;
    ticking?.stop();
    track.stop();
    video.srcObject = null;
    picture?.close?.();
    picture = null;
  }
  return {
    track,
    source,
    pipeline: () => current ?? choosePipeline(effect, { canvas: true, native: false, segmentation }),
    setEffect(next, reload = false) {
      effect = next;
      if (reload) {
        picture?.close?.();
        picture = null;
      }
      if (effect.kind === "image" && picture?.key !== effect.image) pictureDrawn = "";
      wantModel();
      wantPicture();
    },
    stop,
  };
}
