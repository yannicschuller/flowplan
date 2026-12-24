import { useSyncExternalStore } from "react";
import type { z } from "zod";
import { ownSettingSaved } from "@/modules/ui/own-setting-saves";
import { discoveryFoldsOf, NOTHING_FOLDED, sameFolds, type DiscoveryFold, type DiscoveryFolds } from "@/modules/shared/discovery-folds";

// "Verwandte Seiten" and "Verlinkt von" folded below pages (#1201,
// modules/shared/discovery-folds.ts) in the browser: set from the bootstrap
// (modules/app-shell/ui/workspace-app.tsx) and by the chevrons (modules/documents/ui/page-chrome.tsx,
// modules/documents/ui/related-pages.tsx). Other tabs and devices load the bootstrap
// again when it changes (profile.* → profileChanged).
const listeners = new Set<() => void>();
let current: DiscoveryFolds = { ...NOTHING_FOLDED };
// A save on its way wins over a bootstrap loaded meanwhile.
let pending = 0;

function setCurrent(next: DiscoveryFolds) {
  if (sameFolds(next, current)) return;
  current = next;
  listeners.forEach((listener) => listener());
}
export function discoveryFolds(): DiscoveryFolds {
  return current;
}
// The first bootstrap, while rendering (no listener is told), so a folded
// panel shows folded from the start.
let primed = false;
export function primeDiscoveryFolds(value: z.JSONType | undefined) {
  if (primed || value === undefined) return;
  primed = true;
  current = discoveryFoldsOf(value);
}
export function setDiscoveryFoldsFromServer(value: z.JSONType | undefined) {
  if (pending || value === undefined) return;
  primed = true;
  setCurrent(discoveryFoldsOf(value));
}

type DiscoveryFoldCommand = { action: "profile.discoveryFold"; panel: DiscoveryFold; collapsed: boolean };
// At once here, then in the account (profile.discoveryFold, all pages and
// devices). Without a connection the choice holds in this tab.
export async function saveDiscoveryFold<Answer>(mutate: (body: DiscoveryFoldCommand) => Promise<Answer>, panel: DiscoveryFold, collapsed: boolean) {
  setCurrent({ ...current, [panel]: collapsed });
  pending++;
  try {
    await mutate({ action: "profile.discoveryFold", panel, collapsed });
  } catch {
    // Kept for this tab; the next bootstrap brings the account's choice.
  } finally {
    pending--;
    ownSettingSaved();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useDiscoveryFolds(): DiscoveryFolds {
  return useSyncExternalStore(subscribe, discoveryFolds, () => NOTHING_FOLDED);
}
