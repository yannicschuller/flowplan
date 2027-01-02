"use client";
// Ratings on their way (components/study/focus-core.tsx): the next card does
// not wait for them, so they go out one after the other, in the order given.
// What is still on its way when the page is hidden, closed or the session
// left is handed to `backend.keep` as well, which leaves it on the device:
// the browser may end the page any time from then on. So is a rating that
// has waited for a while (a connection that hangs): it is in memory only.
import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import type { FocusBackend, FocusReview } from "./focus-core";

type Answer = Awaited<ReturnType<FocusBackend["rate"]>>;
// From then on a rating without an answer is on the device too.
export const KEEP_AFTER = 10_000;

// `sending`: the caller's own view of it – settles once every rating so far
// is through, also after the session.
export function useRatingQueue(backend: RefObject<FocusBackend>, sending?: RefObject<Promise<unknown>>) {
  const own = useRef<Promise<unknown>>(Promise.resolve());
  const line = sending ?? own;
  const waiting = useRef(new Map<string, FocusReview>());
  const late = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const inOrder = useCallback(
    <T,>(work: () => Promise<T>): Promise<T> => {
      const run = line.current.then(work);
      line.current = run.catch(() => undefined);
      return run;
    },
    [line],
  );
  useEffect(() => {
    const reviews = waiting.current,
      timers = late.current;
    const keep = () => {
      if (reviews.size) backend.current.keep?.([...reviews.values()]);
    };
    const hidden = () => document.visibilityState === "hidden" && keep();
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", keep);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", keep);
      keep();
      for (const timer of timers.values()) clearTimeout(timer);
    };
  }, [backend]);
  return useMemo(
    () => ({
      inOrder,
      // Every rating so far is through (or refused).
      settled: async () => void (await line.current),
      waiting: () => [...waiting.current.values()],
      // `took` and `refused` are told before the next in the line has its turn.
      send: (review: FocusReview, took: (answer: Answer) => void, refused: (error: Error & { status?: number }) => void) => {
        waiting.current.set(review.reviewId, review);
        late.current.set(review.reviewId, setTimeout(() => backend.current.keep?.([review]), KEEP_AFTER));
        return inOrder(async () => {
          const answer = await backend.current.rate(review).catch((e: Error) => e);
          clearTimeout(late.current.get(review.reviewId));
          late.current.delete(review.reviewId);
          waiting.current.delete(review.reviewId);
          if (answer instanceof Error) refused(answer);
          else took(answer);
          return !(answer instanceof Error);
        });
      },
    }),
    [backend, inOrder, line],
  );
}
