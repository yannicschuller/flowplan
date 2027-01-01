"use client";
// Reads again what a component loaded itself when it changes elsewhere: the
// properties behind an open dialog, a view in a dashboard tile (#1827, #1571).
// `pages`: only changes of these pages count, all without them. At most one
// read every `gap` ms, none while the tab is hidden (lib/live-reload.ts).
import { useEffect, useRef } from "react";
import { concernsPages, liveReload } from "@/lib/live-reload";

const GAP_MS = 2000;

export function useWorkspaceChanges(run: () => void, pages?: readonly (string | undefined)[], active = true, gap = GAP_MS) {
  const latest = useRef({ run, pages });
  useEffect(() => {
    latest.current = { run, pages };
  });
  useEffect(() => {
    if (!active) return;
    const reload = liveReload(() => latest.current.run(), gap, {
      now: () => Date.now(),
      hidden: () => document.visibilityState === "hidden",
      setTimeout: (fn, ms) => window.setTimeout(fn, ms),
      clearTimeout: (id) => window.clearTimeout(id as number),
    });
    const changed = (event: Event) => {
      if (concernsPages((event as CustomEvent<string[]>).detail, latest.current.pages)) reload.signal();
    };
    window.addEventListener("flowplan:workspace-changed", changed);
    document.addEventListener("visibilitychange", reload.shown);
    return () => {
      window.removeEventListener("flowplan:workspace-changed", changed);
      document.removeEventListener("visibilitychange", reload.shown);
      reload.stop();
    };
  }, [active, gap]);
}
