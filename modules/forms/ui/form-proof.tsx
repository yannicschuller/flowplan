"use client";
import { useSubscription } from "@/modules/ui/ui/effects";
// The browser's part of the spam protection of anonymous forms (#847,
// modules/forms/form-protection.ts): fetch a challenge when the form opens, solve it
// in a Web Worker (modules/forms/ui/form-pow-worker.ts) while the person fills in
// the form, and hand the solution to the answer. A challenge is valid ten
// minutes, so a form left open gets a fresh one in the background; the
// older one is kept until the fresh one is solved and old enough. Plus the
// honeypot: a field people never see or reach.
import { useCallback, useRef } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { solveSlice, solveTries, type PowJob, type PowResult } from "@/modules/forms/form-pow";
import type { issueChallenge } from "@/modules/forms/form-protection";
import { formApiPath } from "@/modules/forms/form-paths";

// What GET /api/forms/<token>/challenge answers.
type Issued = { challenge: null } | ReturnType<typeof issueChallenge>;
type Solved = { challenge: string; nonce: string; at: number; until: number; minDelay: number };
export type FormProof = { challenge: string; nonce: string };

const REFRESH_MS = 7 * 60_000;
// Taken out of use this long before the server would refuse it.
const MARGIN_MS = 30_000;

// Off the main thread where the browser can; otherwise in slices that leave
// the page responsive.
function solve(challenge: string, bits: number): Promise<string> {
  const onPage = () =>
    new Promise<string>((resolve, reject) => {
      let from = 0;
      const step = () => {
        const nonce = solveSlice(challenge, bits, from, 5_000);
        if (nonce !== null) return resolve(nonce);
        from += 5_000;
        if (from > solveTries(bits)) return reject(new Error("unsolved"));
        setTimeout(step, 0);
      };
      step();
    });
  if (globalThis.Worker === undefined) return onPage();
  return new Promise<string>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./form-pow-worker.ts", import.meta.url), { type: "module" });
    } catch {
      return onPage().then(resolve, reject);
    }
    worker.onmessage = (event: MessageEvent<PowResult>) => {
      worker.terminate();
      if ("nonce" in event.data) resolve(event.data.nonce);
      else reject(new Error(event.data.error));
    };
    worker.onerror = () => {
      worker.terminate();
      onPage().then(resolve, reject);
    };
    worker.postMessage({ challenge, bits } satisfies PowJob);
  });
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// `enabled`: the form is anonymous and public. proof() resolves to the
// solution for the answer (null: the form needs none, or no challenge could
// be had – the server then says why); done() after an answer was stored.
// `path`: where the challenge comes from (a form's by default; a booking
// page's, #1655, has its own).
export function useFormProof(token: string, enabled: boolean, path = formApiPath(token, "/challenge")) {
  const solved = useRef<Solved[]>([]);
  const pending = useRef<Promise<Solved | null> | null>(null);
  const needed = useRef(enabled);

  const fetchOne = useCallback((): Promise<Solved | null> => {
    if (pending.current) return pending.current;
    const run = (async () => {
      try {
        const response = await fetch(path, { cache: "no-store" });
        if (!response.ok) return null;
        const issued: Issued = await response.json();
        if (!issued.challenge) {
          needed.current = false;
          return null;
        }
        const at = Date.now();
        const nonce = await solve(issued.challenge, issued.difficulty);
        const entry: Solved = {
          challenge: issued.challenge,
          nonce,
          at,
          until: at + issued.expiresIn - MARGIN_MS,
          minDelay: issued.minDelay,
        };
        // The newest last; at most two kept.
        solved.current = [...solved.current.filter((s) => s.until > Date.now()), entry].slice(-2);
        return entry;
      } catch {
        return null;
      }
    })().finally(() => {
      pending.current = null;
    });
    pending.current = run;
    return run;
  }, [path]);

  useSubscription(() => {
    needed.current = enabled;
    const refresh = () => { fetchOne().catch(console.error); };
    if (enabled) refresh();
    const timer = enabled ? setInterval(refresh, REFRESH_MS) : undefined;
    return () => clearInterval(timer);
  }, [enabled, fetchOne]);

  const proof = useCallback(async (): Promise<FormProof | null> => {
    if (!enabled || !needed.current) return null;
    const now = Date.now();
    const valid = solved.current.filter((s) => s.until > now);
    // The newest one that is old enough, else the newest at all; none yet
    // (still solving, or the page slept past the validity): a fresh one.
    const chosen = [...valid].reverse().find((s) => now - s.at >= s.minDelay) || valid[valid.length - 1] || (await fetchOne());
    if (!chosen) return null;
    // The server takes an answer only a few seconds after its challenge
    // was issued; whoever is that quick waits the rest of it here
    // ("Wird gesendet …") instead of being refused.
    await wait(Math.max(0, chosen.minDelay - (Date.now() - chosen.at)));
    return { challenge: chosen.challenge, nonce: chosen.nonce };
  }, [enabled, fetchOne]);

  // A stored answer used its challenge up.
  const done = useCallback((used: FormProof | null) => {
    if (!used) return;
    solved.current = solved.current.filter((s) => s.challenge !== used.challenge);
    if (enabled) fetchOne().catch(console.error);
  }, [enabled, fetchOne]);
  return { proof, done };
}

// The honeypot: off screen, hidden from screen readers, not reachable with
// the keyboard and never filled in by the browser. People leave it empty.
export function FormHoneypot({ inputRef }: { inputRef: React.RefObject<HTMLInputElement | null> }) {
  const t = useT();
  return (
    <div className="form-hp absolute top-auto -left-2500 size-px overflow-hidden" aria-hidden="true">
      <label>
        {t("Website (bitte leer lassen)", "Website (please leave empty)")}
        <input ref={inputRef} type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
      </label>
    </div>
  );
}
