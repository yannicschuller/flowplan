// Where the browser cuts its microphone into caption chunks (#1316) – pure,
// so it runs in the browser (modules/calls/ui/call-features.tsx) and in the
// tests alike. Fed the microphone's level (RMS of an AnalyserNode) every few
// milliseconds, it says when to cut:
//
//   speech    a level above SPEECH_ON starts speech; it lasts until the
//             level drops below SPEECH_OFF (hysteresis: a short dip between
//             two words is no pause).
//   "send"    after at least MIN_SPAN_MS since the speech began, at the first
//             pause of PAUSE_MS – or at MAX_SPAN_MS of speech, mid-word if
//             need be (the next chunk goes on from there). Only a chunk with
//             at least MIN_VOICED_MS of speech in it is sent.
//   "roll"    nothing said for ROLL_MS: the chunk is thrown away and a new
//             one begins, so a chunk starts at most that long before its
//             speech (the recorder keeps running through it – no audio is
//             lost at a cut, modules/calls/captions.ts).
export const CHUNKER = {
  SPEECH_ON: 0.02,
  SPEECH_OFF: 0.012,
  MIN_SPAN_MS: 1500,
  MAX_SPAN_MS: 3000,
  PAUSE_MS: 300,
  MIN_VOICED_MS: 250,
  ROLL_MS: 1500,
} as const;
export type ChunkerOptions = { [K in keyof typeof CHUNKER]: number };

export type ChunkerState = {
  // In speech right now (hysteresis).
  speaking: boolean;
  // Milliseconds since this chunk began.
  elapsed: number;
  // Milliseconds since the first speech in this chunk (-1: none yet).
  span: number;
  // Milliseconds of speech in this chunk.
  voiced: number;
  // Milliseconds since speech last ended in this chunk.
  quiet: number;
};
export type ChunkerStep = "none" | "send" | "roll";

export const newChunk = (speaking = false): ChunkerState => ({ speaking, elapsed: 0, span: speaking ? 0 : -1, voiced: 0, quiet: 0 });

// The microphone's level: the root mean square of the samples.
export function rms(samples: ArrayLike<number>) {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

// One step of `ms` milliseconds at `level`: the next state and whether to
// cut. After "send" or "roll" the caller starts the next chunk with
// newChunk(next.speaking) – speech that goes on stays speech.
type ChunkResult = { state: ChunkerState; step: ChunkerStep };
export function chunkStep(state: ChunkerState, level: number, ms: number, o: ChunkerOptions = CHUNKER): ChunkResult {
  const speaking = state.speaking ? level >= o.SPEECH_OFF : level > o.SPEECH_ON;
  const next: ChunkerState = {
    speaking,
    elapsed: state.elapsed + ms,
    span: state.span >= 0 ? state.span + ms : speaking ? ms : -1,
    voiced: state.voiced + (speaking ? ms : 0),
    quiet: speaking ? 0 : state.quiet + ms,
  };
  if (next.span < 0) return { state: next, step: next.elapsed >= o.ROLL_MS ? "roll" : "none" };
  const cut = next.span >= o.MAX_SPAN_MS || (next.span >= o.MIN_SPAN_MS && !speaking && next.quiet >= o.PAUSE_MS);
  // A click or a cough (too little speech): thrown away like silence.
  if (cut) return { state: next, step: next.voiced >= o.MIN_VOICED_MS ? "send" : "roll" };
  return { state: next, step: "none" };
}
