// Solves the proof-of-work of an anonymous form (#847, lib/form-pow.ts) off
// the page's main thread, while the person fills in the form
// (components/form-proof.ts). In: the challenge and its difficulty; out:
// the nonce. Nothing else leaves or enters.
import { solveSlice, type PowJob, type PowResult } from "@/lib/form-pow";

const post = (message: PowResult) => (self as unknown as { postMessage: (m: PowResult) => void }).postMessage(message);
self.addEventListener("message", (event: MessageEvent<PowJob>) => {
  const { challenge, bits } = event.data;
  // 2^bits tries on average; far more means something is wrong.
  const limit = 2 ** Math.min(bits + 8, 30);
  for (let from = 0; from < limit; from += 50_000) {
    const nonce = solveSlice(challenge, bits, from, 50_000);
    if (nonce !== null) return post({ nonce });
  }
  post({ error: "unsolved" });
});
