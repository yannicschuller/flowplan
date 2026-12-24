// The one "+" of the phone layout (#1606): the bottom bar's. A database
// opened as the page gives it its own job – a new record – while it shows;
// everywhere else it makes a new page (modules/app-shell/ui/mobile-tab-bar.tsx).
import { useSyncExternalStore } from "react";
import { useSubscription } from "./effects";
import { useLiveRef } from "./use-live-ref";

export type PhoneNewAction = { run: () => void };
let actions: PhoneNewAction[] = [];
const listeners = new Set<() => void>();
const change = (next: PhoneNewAction[]) => {
  actions = next;
  for (const listener of listeners) listener();
};

/** Takes the "+" over; returns the release. The latest one counts. */
export function setPhoneNewAction(run: () => void) {
  const action = { run };
  change([...actions, action]);
  return () => change(actions.filter((a) => a !== action));
}
export const phoneNewAction = () => actions.at(-1) ?? null;

/** The "+" runs `run` as long as the calling component is on screen. */
export function useRegisterPhoneNew(run: () => void) {
  const latest = useLiveRef(run);
  useSubscription(() => setPhoneNewAction(() => latest.current?.()), [latest]);
}
export const usePhoneNewAction = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    phoneNewAction,
    () => null,
  );
