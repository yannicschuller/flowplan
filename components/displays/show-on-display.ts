// "Show on a display" (#1479) from wherever a page is presented: the page
// menu, the presentation mode, a whiteboard. The dialog and the remote live
// in one place (present-host.tsx) and hear of it here.
import { useSyncExternalStore } from "react";

export type ShowRequest = { pageId: string; index?: number };
export const SHOW_EVENT = "flowplan:show-on-display";
export const showOnDisplay = (request: ShowRequest) => void window.dispatchEvent(new CustomEvent<ShowRequest>(SHOW_EVENT, { detail: request }));

// The presentation this tab controls: kept over a reload and on the way from
// the remote's own page (/remote/<id>) into the app, so its bar leads back.
const KEPT = "flowplan:presenting";
let presenting: boolean | null = null;
export function keepPresentation(id: string | null) {
  presenting = !!id;
  try {
    if (id) sessionStorage.setItem(KEPT, id);
    else sessionStorage.removeItem(KEPT);
  } catch {}
}
export function keptPresentation(): string | null {
  try {
    return sessionStorage.getItem(KEPT);
  } catch {
    return null;
  }
}
export const isPresenting = () => (presenting ??= !!keptPresentation());
// Read again with each render: one goes on in a workspace without displays of
// its own, also after a reload (the server's page does not know of it).
const never = () => () => {};
export const usePresenting = () => useSyncExternalStore(never, isPresenting, () => false);

// Whether this workspace has a display this person may present on (the
// bootstrap's instance.presentDisplays); without one nothing offers it.
let available = false;
const listeners = new Set<() => void>();
export function setPresentDisplays(on: boolean) {
  if (on === available) return;
  available = on;
  for (const listener of listeners) listener();
}
export const usePresentDisplays = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => available,
    () => false,
  );
