import { z } from "zod";
import { useSyncExternalStore } from "react";
import { ownSettingSaved } from "./own-setting-saves";
import { listDelta, type ListDelta } from "@/modules/shared/list-delta";
import { hiddenSidebarToolsOf, sameHiddenSidebarTools, type SidebarToolId } from "@/modules/shared/sidebar-tools-pref";

// "Symbole unten in der Seitenleiste" (#589, modules/shared/sidebar-tools-pref.ts) in
// the browser: set from the bootstrap (modules/app-shell/ui/workspace-app.tsx), by
// the settings and by the row's own menu ("Aus Leiste ausblenden"); the
// sidebar reads it.
const listeners = new Set<() => void>();
const NONE: SidebarToolId[] = [];
let current: SidebarToolId[] = NONE;
const emit = () => listeners.forEach((listener) => listener());

export function hiddenSidebarTools(): SidebarToolId[] {
  return current;
}
function setLocal(value: z.JSONType | readonly SidebarToolId[] | undefined) {
  const next = hiddenSidebarToolsOf(value);
  if (sameHiddenSidebarTools(next, current)) return;
  current = next;
  emit();
}
// The first bootstrap, while the app renders for the first time: taken
// without telling anyone (nothing has read it yet), so hidden symbols never
// flash up.
let primed = false;
export function primeHiddenSidebarTools(value: z.JSONType | undefined) {
  if (primed || value === undefined) return;
  primed = true;
  current = hiddenSidebarToolsOf(value);
}
// A save on its way wins over a bootstrap loaded meanwhile (it was read
// before the save).
let pending = 0;
export function setHiddenSidebarToolsFromServer(value: z.JSONType | undefined) {
  if (pending) return;
  primed = true;
  setLocal(value);
}
// The person's choice: at once here, then on the server
// (profile.sidebarTools, all devices); back to the previous one when that
// fails. Saves go one after the other, each with only what changed
// (`hide` / `show`, #945) – the server merges it into the list as stored,
// so a change made meanwhile in another tab or app stays. The server's
// answer (the merged list) is taken once no other save is on its way.
let queue: Promise<unknown> = Promise.resolve();
export function saveHiddenSidebarTools<Answer>(next: readonly SidebarToolId[], save: (delta: ListDelta<SidebarToolId>) => Promise<Answer>): Promise<Answer> {
  const before = current;
  setLocal(next);
  const delta = listDelta(before, current);
  pending++;
  const done = queue.then(() => save(delta));
  queue = Promise.allSettled([done]);
  return done
    .then((result) => {
      const saved = (z.object({ hidden: z.json().optional() }).safeParse(result).data)?.hidden;
      if (pending === 1 && saved !== undefined) setLocal(saved);
      return result;
    })
    .catch((e) => {
      setLocal(before);
      throw e;
    })
    .finally(() => {
      pending--;
      ownSettingSaved();
    });
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useHiddenSidebarTools(): SidebarToolId[] {
  return useSyncExternalStore(subscribe, hiddenSidebarTools, () => NONE);
}
