import { useSyncExternalStore } from "react";

// Where a card is: the page (and record) in the app, or the link on a
// published page – the server checks that the embed is on it.
export type NextcloudContext = { pageId?: string; rowId?: string; shareToken?: string };

// Nextcloud embeds (#1274) in the browser: the servers the administrators
// listed (from the workspace's bootstrap; unknown on published pages, where
// the server answers when someone loads) and whether this person chose
// "always load" (only in the app, signed in). Loaded files are remembered
// per tab for a little less than the server keeps them (modules/nextcloud/nextcloud.ts).
export type NextcloudConsentState = {
  // Settings → Instance "Nextcloud-Server"; null: not known here.
  servers: readonly string[] | null;
  // The person's "Nextcloud-Einbettungen immer laden" (modules/nextcloud/nextcloud-embeds-pref.ts).
  always: boolean;
  // Signed in with the app's bootstrap: the choice can be saved.
  account: boolean;
};
let state: NextcloudConsentState = { servers: null, always: false, account: false };
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const sameList = (a: readonly string[] | null, b: readonly string[] | null) => a === b || (!!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]));
export function nextcloudConsentState() {
  return state;
}
export function setNextcloudConsent(next: Partial<NextcloudConsentState>) {
  const merged = { ...state, ...next };
  if (sameList(merged.servers, state.servers) && merged.always === state.always && merged.account === state.account) return;
  state = merged;
  notify();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const serverState: NextcloudConsentState = { servers: null, always: false, account: false };
export function useNextcloudConsent(): NextcloudConsentState {
  return useSyncExternalStore(subscribe, nextcloudConsentState, () => serverState);
}

// What a load answered (POST /api/nextcloud), kept in this tab.
export type NextcloudOpened = { src: string | null; name: string; size: number; mime: string; view: "pdf" | "image" | "office" | "text" | "other" };
const KEEP_MS = 12 * 60_000;
const opened = new Map<string, { at: number; value: NextcloudOpened }>();
export function rememberedNextcloud(key: string): NextcloudOpened | null {
  const hit = opened.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > KEEP_MS) {
    opened.delete(key);
    return null;
  }
  return hit.value;
}
export function rememberNextcloud(key: string, value: NextcloudOpened | null) {
  if (value) opened.set(key, { at: Date.now(), value });
  else opened.delete(key);
}
