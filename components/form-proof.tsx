"use client";
// The browser's part of the spam protection of anonymous forms (#847,
// lib/form-protection.ts): fetch a challenge when the form opens, solve it
// in a Web Worker (components/form-pow-worker.ts) while the person fills in
// the form, and hand the solution to the answer. A challenge is valid ten
// minutes, so a form left open gets a fresh one in the background; the
// older one is kept until the fresh one is solved and old enough. Plus the
// honeypot: a field people never see or reach.
import { useCallback, useEffect, useRef } from "react";
import { useT } from "./i18n";
import { solveSlice, type PowJob, type PowResult } from "@/lib/form-pow";

type Issued = { challenge: string | null; difficulty?: number; expiresIn?: number; minDelay?: number };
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
        if (from > 2 ** Math.min(bits + 8, 30)) return reject(new Error("unsolved"));
        setTimeout(step, 0);
      };
      step();
    });
  if (typeof Worker === "undefined") return onPage();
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
export function useFormProof(token: string, enabled: boolean, path = `/api/forms/${encodeURIComponent(token)}/challenge`) {
  const solved = useRef<Solved[]>([]);
  const pending = useRef<Promise<Solved | null> | null>(null);
  const needed = useRef(enabled);

  const fetchOne = useCallback((): Promise<Solved | null> => {
    if (pending.current) return pending.current;
    const run = (async () => {
      const response = await fetch(path, { cache: "no-store" });
      if (!response.ok) return null;
      const issued = (await response.json()) as Issued;
      if (!issued.challenge) {
        needed.current = false;
        return null;
      }
      const at = Date.now();
      const nonce = await solve(issued.challenge, issued.difficulty || 16);
      const entry: Solved = {
        challenge: issued.challenge,
        nonce,
        at,
        until: at + (issued.expiresIn || 600_000) - MARGIN_MS,
        minDelay: issued.minDelay ?? 3_000,
      };
      // The newest last; at most two kept.
      solved.current = [...solved.current.filter((s) => s.until > Date.now()), entry].slice(-2);
      return entry;
    })()
      .catch(() => null)
      .finally(() => {
        pending.current = null;
      });
    pending.current = run;
    return run;
  }, [path]);

  useEffect(() => {
    needed.current = enabled;
    if (!enabled) return;
    void fetchOne();
    const timer = setInterval(() => void fetchOne(), REFRESH_MS);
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
  const done = useCallback(
    (used: FormProof | null) => {
      if (!used) return;
      solved.current = solved.current.filter((s) => s.challenge !== used.challenge);
      if (enabled) void fetchOne();
    },
    [enabled, fetchOne],
  );
  return { proof, done };
}

// The honeypot: off screen, hidden from screen readers, not reachable with
// the keyboard and never filled in by the browser. People leave it empty.
export function FormHoneypot({ inputRef }: { inputRef: React.RefObject<HTMLInputElement | null> }) {
  const t = useT();
  return (
    <div className="form-hp" aria-hidden="true">
      <label>
        {t("Website (bitte leer lassen)", "Website (please leave empty)")}
        <input ref={inputRef} type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
      </label>
    </div>
  );
}
