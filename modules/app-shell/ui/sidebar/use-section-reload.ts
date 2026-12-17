// A sidebar section that loads its own entries (recent pages, upcoming
// meetings, a database view) asks again when the workspace's live signal
// names what it shows: a count that changes a second after the last such
// event (several changes in a row ask once).
import { z } from "zod";
import { useEffectEvent, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";

// The keys a live event names (pages, calls); null: it names none – all
// may have changed (a reconnect).
const namedKeys = z.array(z.string()).nullable().catch(null);

// `events`: window events (e.g. "flowplan:workspace-changed"); `wanted`:
// whether the keys an event names concern this section (none: every event
// does; an event naming no keys always does).
export function useSectionReload(events: readonly string[], wanted?: (keys: readonly string[]) => boolean) {
  const [reload, setReload] = useState(0);
  const key = events.join(" ");
  const concerns = useEffectEvent((keys: readonly string[] | null) => !wanted || !keys?.length || wanted(keys));
  useSubscription(() => {
    let soon = 0;
    const changed = (e: Event) => {
      if (e instanceof CustomEvent && !concerns(namedKeys.parse(e.detail ?? null))) return;
      window.clearTimeout(soon);
      soon = window.setTimeout(() => setReload((n) => n + 1), 1000);
    };
    const names = key.split(" ");
    for (const name of names) window.addEventListener(name, changed);
    return () => {
      window.clearTimeout(soon);
      for (const name of names) window.removeEventListener(name, changed);
    };
  }, [key]);
  return reload;
}
