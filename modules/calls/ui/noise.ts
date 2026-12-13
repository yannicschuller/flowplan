// "Rauschunterdrückung (verstärkt)" in a call: the microphone through
// RNNoise (Xiph's recurrent network for noise suppression, BSD-3-Clause)
// in an AudioWorklet, as built by @sapphi-red/web-noise-suppressor (MIT).
// On top of the browser's own noise suppression (which stays on). Loaded
// only when someone switches it on (a dynamic import of this module), its
// files from Flowplan's own origin (app/calls-media: the worklet's module and
// the WebAssembly, with SIMD where the browser has it, about 150 KB).
// The worklet compiles the WebAssembly ('wasm-unsafe-eval', proxy.ts).
// The track it gives is what the others hear – peer to peer and through
// LiveKit alike; stop() ends it (the microphone is the caller's).
import { loadRnnoise, RnnoiseWorkletNode } from "@sapphi-red/web-noise-suppressor";

export const NOISE_FILES = {
  worklet: "/calls-media/rnnoise-worklet.js",
  wasm: "/calls-media/rnnoise.wasm",
  simd: "/calls-media/rnnoise_simd.wasm",
};

let binary: Promise<ArrayBuffer> | null = null;

export type Denoised = { track: MediaStreamTrack; stop: () => void };
export async function denoise(microphone: MediaStreamTrack): Promise<Denoised> {
  // RNNoise works at 48 kHz.
  const context = new AudioContext({ sampleRate: 48_000, latencyHint: "interactive" });
  try {
    binary ??= loadRnnoise({ url: NOISE_FILES.wasm, simdUrl: NOISE_FILES.simd }).catch((error) => {
      binary = null;
      throw error;
    });
    const wasmBinary = await binary;
    await context.audioWorklet.addModule(NOISE_FILES.worklet);
    const source = context.createMediaStreamSource(new MediaStream([microphone]));
    const node = new RnnoiseWorkletNode(context, { maxChannels: 1, wasmBinary });
    const destination = context.createMediaStreamDestination();
    source.connect(node).connect(destination);
    if (context.state === "suspended") await context.resume().catch(() => console.warn("Call noise suppression could not resume"));
    const track = destination.stream.getAudioTracks()[0];
    if (!track) throw new Error("No track");
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      try {
        source.disconnect();
        node.disconnect();
        node.destroy();
      } catch {}
      track.stop();
      context.close().catch(() => console.warn("Call noise suppression cleanup failed"));
    };
    return { track, stop };
  } catch (error) {
    context.close().catch(() => console.warn("Call noise suppression cleanup failed"));
    throw error;
  }
}
