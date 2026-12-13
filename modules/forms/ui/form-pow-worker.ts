// Solves the proof-of-work of an anonymous form (#847, modules/forms/form-pow.ts) off
// the page's main thread, while the person fills in the form
// (modules/forms/ui/form-proof.tsx). In: the challenge and its difficulty; out:
// the nonce. Nothing else leaves or enters.
import { solveSlice, solveTries, type PowJob, type PowResult } from "@/modules/forms/form-pow";

const post = (message: PowResult) => self.postMessage(message);
self.addEventListener("message", (event: MessageEvent<PowJob>) => {
  const { challenge, bits } = event.data;
  const limit = solveTries(bits);
  for (let from = 0; from < limit; from += 50_000) {
    const nonce = solveSlice(challenge, bits, from, 50_000);
    if (nonce !== null) return post({ nonce });
  }
  post({ error: "unsolved" });
});
