"use client";
// Reads again what a component loaded itself when it changes elsewhere: the
// properties behind an open dialog, a view in a dashboard tile (#1827, #1571).
// `pages`: only changes of these pages count, all without them. At most one
// read every GAP_MS, none while the tab is hidden (modules/ui/live-reload.ts).
import { useEffectEvent } from "react";
import { concernsPages, liveReload } from "@/modules/ui/live-reload";
import { useSubscription } from "./effects";

const GAP_MS = 2000;

export function useWorkspaceChanges(run: () => void, pages?: readonly (string | undefined)[], active = true) {
  const read = useEffectEvent(() => run());
  const concerned = useEffectEvent((changed: string[] | undefined) => concernsPages(changed, pages));
  useSubscription(() => {
    if (!active) return () => {};
    const reload = liveReload(() => read(), GAP_MS, {
      now: () => Date.now(),
      hidden: () => document.visibilityState === "hidden",
      setTimeout: (fn, ms) => window.setTimeout(fn, ms),
      clearTimeout: (id) => window.clearTimeout(id),
    });
    const changed = (event: Event) => {
      if (concerned(event instanceof CustomEvent ? event.detail : undefined)) reload.signal();
    };
    window.addEventListener("flowplan:workspace-changed", changed);
    document.addEventListener("visibilitychange", reload.shown);
    return () => {
      window.removeEventListener("flowplan:workspace-changed", changed);
      document.removeEventListener("visibilitychange", reload.shown);
      reload.stop();
    };
  }, [active]);
}
