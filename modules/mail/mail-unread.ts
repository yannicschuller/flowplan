// The unread mail count for the Mail tab's badge and the phone's bottom bar
// (docs/specs/mail.md, part 3). The mail client (a chunk loaded on demand,
// modules/mail/ui) writes it once it is unlocked and has counted the
// inboxes; the shell only reads it here, so the badge needs none of the
// client's code. Zero while locked. Nothing of it goes to the server.
import { useSyncExternalStore } from "react";

let unread = 0;
const listeners = new Set<() => void>();

export function setMailUnread(count: number) {
  const next = Math.max(0, Math.floor(count) || 0);
  if (next === unread) return;
  unread = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useMailUnread = () => useSyncExternalStore(subscribe, () => unread, () => 0);
