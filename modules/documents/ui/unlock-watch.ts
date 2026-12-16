"use client";
// An open page behind a protection (#950) or a journal PIN switches to its
// lock screen as soon as the unlock ends – without a reload. Loaded only
// while such a page is open (modules/app-shell/ui/workspace-app.tsx, split-pane.tsx).
//
// What sets off a check (`check` loads the page again: still unlocked, it
// comes back with the new `until`; locked, with the lock screen's data):
// - the unlock's `until` (from the page data) passing; a few seconds
//   before, what was typed goes out (`flush`) – a save on a protected page
//   keeps its space open, and anything not sent stays on this device and
//   goes out after the next unlock (modules/screens/ui/editor.tsx, IndexedDB);
// - a request of this tab about the page answered 423, or its live
//   channel closed by the server's lock (modules/page-locks/unlock-streams.ts);
// - "Sperren" in another tab of this browser (modules/page-locks/unlock-signal.ts);
// - the tab shown again after the time passed (timers sleep in hidden tabs).
import { z } from "zod";
import { LOCKED_EVENT, UNLOCK_CHANNEL, type LockedDetail } from "@/modules/page-locks/unlock-signal";

export const FLUSH_LEAD_MS = 5_000;
export const RECHECK_MS = 3_000;
const MAX_TIMEOUT = 2_147_000_000;

export type UnlockWatch = {
  // "protected:<space id>" and/or "journal:<journal id>".
  keys: string[];
  // The open page and the pages that lock it.
  ids: string[];
  // When the (earliest) unlock ends; null: not known.
  until: number | null;
  flush: () => Promise<void>;
  check: () => Promise<void>;
};

export function matchesLock(keys: string[], lock: z.JSONType | undefined) {
  const key = z.string().safeParse(lock);
  if (!key.success) return false;
  return keys.includes(key.data) || (key.data === "protected:*" && keys.some((other) => other.startsWith("protected:")));
}

export function watchUnlock(w: UnlockWatch): () => void {
  let stopped = false,
    checking = false,
    again = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (run: () => void, ms: number) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!stopped) run();
    }, Math.max(0, Math.min(ms, MAX_TIMEOUT)));
    timers.add(timer);
  };
  const check = () => {
    if (stopped) return;
    // One at a time; a signal meanwhile asks once more afterwards.
    if (checking) {
      again = true;
      return;
    }
    checking = true;
    const finished = () => {
      checking = false;
      if (again && !stopped) {
        again = false;
        check();
      }
    };
    try {
      w.check().then(finished, finished);
    } catch {
      finished();
    }
  };
  // After the unlock ran out: checked until the page data changes (the
  // owner then stops this watch) – the device's clock may run ahead.
  const expired = () => {
    check();
    later(expired, RECHECK_MS);
  };
  if (w.until !== null) {
    const left = w.until - Date.now();
    if (left > FLUSH_LEAD_MS) later(() => {
      Promise.resolve().then(() => w.flush()).catch(check);
    }, left - FLUSH_LEAD_MS);
    later(expired, left + 250);
  }
  const about = (detail: LockedDetail | undefined) =>
    !!detail && ((!!detail.pageId && w.ids.includes(detail.pageId)) || w.ids.some((id) => detail.url.includes(id)));
  const onLocked = (event: CustomEvent<LockedDetail>) => {
    if (about(event.detail)) check();
  };
  const onMessage = (event: MessageEvent) => {
    if (matchesLock(w.keys, (z.object({ lock: z.json().optional() }).safeParse(event.data).data)?.lock)) check();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== UNLOCK_CHANNEL || !event.newValue) return;
    try {
      if (matchesLock(w.keys, JSON.parse(event.newValue).lock)) check();
    } catch {}
  };
  const onShown = () => {
    if (document.visibilityState !== "hidden" && w.until !== null && Date.now() >= w.until) check();
  };
  let channel: BroadcastChannel | null = null;
  try {
    channel = new BroadcastChannel(UNLOCK_CHANNEL);
    channel.addEventListener("message", onMessage);
  } catch {
    channel = null;
  }
  window.addEventListener(LOCKED_EVENT, onLocked);
  window.addEventListener("storage", onStorage);
  window.addEventListener("focus", onShown);
  document.addEventListener("visibilitychange", onShown);
  return () => {
    stopped = true;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    channel?.close();
    window.removeEventListener(LOCKED_EVENT, onLocked);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("focus", onShown);
    document.removeEventListener("visibilitychange", onShown);
  };
}

declare global {
  interface WindowEventMap {
    [LOCKED_EVENT]: CustomEvent<LockedDetail>;
  }
}
