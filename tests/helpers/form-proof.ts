// A solved proof-of-work for an anonymous form (#847, lib/form-protection.ts),
// for tests that call the form route directly: a challenge of this server,
// issued `ageMs` ago (old enough for the minimum time by default), and its
// nonce found with node:crypto.
import { createHash } from "node:crypto";

export function solveChallenge(challenge: string, bits: number) {
  for (let n = 0; ; n++) {
    const nonce = n.toString(36);
    const hash = createHash("sha256").update(`${challenge}:${nonce}`).digest();
    let zeros = 0;
    for (const byte of hash) {
      if (byte === 0) {
        zeros += 8;
        continue;
      }
      zeros += Math.clz32(byte) - 24;
      break;
    }
    if (zeros >= bits) return nonce;
  }
}

export async function solvedProof(token: string, ageMs = 5_000) {
  const { issueChallenge } = await import("../../lib/form-protection");
  const issued = issueChallenge(token, Date.now() - ageMs);
  return { challenge: issued.challenge, nonce: solveChallenge(issued.challenge, issued.difficulty) };
}
