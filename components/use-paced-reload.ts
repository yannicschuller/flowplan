"use client";
// Keeps what a view loaded itself up to date (an embedded database, a record
// of another database, …): again when the live signal names one of its
// `pages`, and by a slow timer as a safety net – both one load at a time
// (lib/paced-reload.ts), none while the tab is hidden or offline.
// Returns the load itself, for the first one, "Try again" and after a change.
import { useEffect, useRef, useState } from "react";
import { LIVE_PAUSE_MS, pacedReload, POLL_PAUSE_MS, TICK_MS } from "@/lib/paced-reload";
import { useWorkspaceChanges } from "./use-workspace-changes";
import { noticesLive } from "./workspace-live";

export function usePacedReload<T>(
  run: () => Promise<T>,
  // settled: nothing is missing; until then the timer asks at every tick.
  // timer: false for a view that only follows the signal.
  // of: what is loaded; something else does not wait for the load before.
  { pages, settled = true, active = true, timer: timed = true, of }: { pages: readonly (string | undefined)[]; settled?: boolean; active?: boolean; timer?: boolean; of?: string },
): () => Promise<T> {
  const latest = useRef({ run, settled });
  useEffect(() => {
    latest.current = { run, settled };
  });
  const paced = () => ({ of, reload: pacedReload(() => latest.current.run()) });
  const [own, setOwn] = useState(paced);
  if (own.of !== of) setOwn(paced);
  const { reload } = own;
  useWorkspaceChanges(() => void reload.ask().catch(() => {}), pages, active);
  useEffect(() => {
    if (!active || !timed) return;
    const timer = setInterval(() => {
      if (navigator.onLine && document.visibilityState === "visible") reload.tick(latest.current.settled ? (noticesLive() ? LIVE_PAUSE_MS : POLL_PAUSE_MS) : 0);
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [active, timed, reload]);
  return reload.ask;
}
