import { z } from "zod";
// A solved proof-of-work for an anonymous form (#847), for specs that send
// an answer straight to POST /api/forms/<token> as a script would: the
// challenge from the form's endpoint, its nonce found with node:crypto, and
// the minimum time waited out (unless `wait` is false).
import type { APIRequestContext } from "@playwright/test";
import { solveChallenge } from "../helpers/form-proof";

export async function formProof(request: APIRequestContext, base: string, token: string, wait = true) {
  const response = await request.get(`${base}/api/forms/${token}/challenge`);
  if (!response.ok()) throw new Error(`challenge: ${response.status()}`);
  const issued = z.looseObject({ challenge: z.string(), difficulty: z.number(), minDelay: z.number() }).parse(await response.json());
  const at = Date.now();
  const proof = { challenge: issued.challenge, nonce: solveChallenge(issued.challenge, issued.difficulty) };
  if (wait) await new Promise((resolve) => setTimeout(resolve, Math.max(0, issued.minDelay + 100 - (Date.now() - at))));
  return proof;
}
