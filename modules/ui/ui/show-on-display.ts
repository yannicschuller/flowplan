// "Show on a display" (#1479) from wherever a page is presented: the page
// menu, the presentation mode, a whiteboard. The dialog and the remote live
// in one place (present-host.tsx) and hear of it here.
import { useSyncExternalStore } from "react";

// `menu`: asked for from the open page's own menu, so the choice hangs from it.
export type ShowRequest = { pageId: string; index?: number; menu?: boolean };
export const SHOW_EVENT = "flowplan:show-on-display";
export class ShowOnDisplayEvent extends Event {
  constructor(readonly request: ShowRequest) {
    super(SHOW_EVENT);
  }
}
export function showOnDisplay(request: ShowRequest) {
  window.dispatchEvent(new ShowOnDisplayEvent(request));
}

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
      return () => {
        listeners.delete(listener);
      };
    },
    () => available,
    () => false,
  );
