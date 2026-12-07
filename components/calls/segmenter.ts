// The person segmentation of a call's camera effects (lib/calls/
// video-effects.ts): MediaPipe's Image Segmenter (@mediapipe/tasks-vision,
// Apache-2.0) with the selfie segmentation model for landscape frames
// (selfie_segmenter_landscape, Apache-2.0, 250 KB, 256 × 144). Loaded only
// when someone switches on a blur or a background (a dynamic import of this
// module), and everything from Flowplan's own origin: the WebAssembly and
// its loader from app/calls-media (the package's files, unchanged), the
// model from public/call-effects. The loader is a same-origin script the
// page adds ('strict-dynamic' trusts it); WebAssembly needs
// 'wasm-unsafe-eval', which the policy has (proxy.ts). Runs on the CPU
// (XNNPACK): the same everywhere, no WebGL context of its own.
import { FilesetResolver, ImageSegmenter } from "@mediapipe/tasks-vision";
import { MASK_HEIGHT, MASK_WIDTH, personMaskIndex } from "@/lib/calls/video-effects";

export const SEGMENTER_FILES = "/calls-media";
export const SEGMENTER_MODEL = "/call-effects/selfie-segmenter-landscape.tflite";

export type Segmenter = {
  // The person's confidence per pixel (MASK_WIDTH × MASK_HEIGHT), or null
  // when this frame gave none. `frame`: the camera drawn at that size.
  segment(frame: HTMLCanvasElement, at: number): Float32Array | null;
  close(): void;
};

export async function createSegmenter(): Promise<Segmenter> {
  const files = await FilesetResolver.forVisionTasks(SEGMENTER_FILES);
  const segmenter = await ImageSegmenter.createFromOptions(files, {
    baseOptions: { modelAssetPath: SEGMENTER_MODEL, delegate: "CPU" },
    runningMode: "VIDEO",
    outputCategoryMask: false,
    outputConfidenceMasks: true,
  });
  let labels: string[] = [];
  try {
    labels = segmenter.getLabels();
  } catch {}
  let last = 0;
  return {
    segment(frame, at) {
      // Timestamps must grow.
      const now = Math.max(at, last + 1);
      last = now;
      const result = segmenter.segmentForVideo(frame, now);
      try {
        const masks = result.confidenceMasks ?? [];
        const mask = masks[personMaskIndex(labels, masks.length)];
        if (!mask || mask.width !== MASK_WIDTH || mask.height !== MASK_HEIGHT) return mask ? resize(mask.getAsFloat32Array(), mask.width, mask.height) : null;
        return mask.getAsFloat32Array().slice();
      } finally {
        result.close();
      }
    },
    close() {
      try {
        segmenter.close();
      } catch {}
    },
  };
}

// A mask of another size (the frame was not 256 × 144) to the mask's size, nearest pixel.
function resize(source: Float32Array, width: number, height: number) {
  const out = new Float32Array(MASK_WIDTH * MASK_HEIGHT);
  for (let y = 0; y < MASK_HEIGHT; y++) {
    const sy = Math.min(height - 1, Math.floor((y * height) / MASK_HEIGHT));
    for (let x = 0; x < MASK_WIDTH; x++) out[y * MASK_WIDTH + x] = source[sy * width + Math.min(width - 1, Math.floor((x * width) / MASK_WIDTH))];
  }
  return out;
}
