"use client";
// What waits on this device while its page is closed (#1561): looks after a
// reload or restart, when the connection or the live channel comes back,
// after an unlock and every few seconds, and has it sent. The sender
// (modules/unsent/ui/unsent-send.ts) loads only then: nothing waits for most people
// most of the time.
import { useCallback, useEffectEvent, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import type { WaitingPage } from "@/modules/unsent/unsent";
import { isUnsentKey, unsentEntries, waitingPages } from "@/modules/unsent/unsent";
import { useE2ee } from "@/modules/auth/ui/e2ee-store";
import { noteEarlierStores, restoreNotes, setUnsentAccount, UNSENT_EVENT, unsentStorage } from "./unsent-store";

const EVERY_MS = 10_000;

// Without a connection the code may not load: the next look tries again.
export async function sendUnsentNow(userId: string, force = false) {
  if (!navigator.onLine) return;
  const sender = await import("./unsent-send").catch(() => console.warn("The sender of unsent changes did not load"));
  await sender?.sendUnsentNow(userId, force);
}
function sendSoon(userId: string, force = false) {
  sendUnsentNow(userId, force).catch(() => console.warn("Unsent changes wait for the next try"));
}
async function restoreWaiting(userId: string, done: () => void) {
  await Promise.all([restoreNotes(userId), noteEarlierStores(userId)]);
  done();
}

// The text of a document that can not be sent, for the person to copy.
export const unsentText = async (name: string) => (await import("./unsent-send")).unsentText(name);

// In the open workspace: sends, and the pages that wait.
export function useUnsentSync(userId: string, titleOf: (pageId: string) => string | undefined, online: boolean) {
  // While rendering: editors of this render keep their notes for this account.
  if (globalThis.window) setUnsentAccount(userId, titleOf);
  const [waiting, setWaiting] = useState<WaitingPage[]>([]);
  const unlocked = useE2ee().unlocked;
  const look = useCallback(() => {
    const notes = unsentStorage();
    const next = notes ? waitingPages(unsentEntries(notes, userId), Date.now(), online && navigator.onLine) : [];
    setWaiting((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
  }, [userId, online]);
  const lookNow = useEffectEvent(look);
  useSubscription(() => {
    const now = setTimeout(look, 0);
    return () => clearTimeout(now);
  }, [look]);
  useSubscription(() => {
    let soon: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      if (soon) return;
      soon = setTimeout(() => {
        soon = undefined;
        lookNow();
      }, 1000);
    };
    const other = (e: StorageEvent) => {
      if (e.key === null || isUnsentKey(e.key, userId)) later();
    };
    // Without anything waiting this reads localStorage and asks nothing.
    const send = () => {
      const notes = unsentStorage();
      if (notes && unsentEntries(notes, userId).length) sendSoon(userId);
      later();
    };
    let open = true;
    const start = () => {
      restoreWaiting(userId, () => {
        if (open) send();
      }).catch(() => console.warn("Unsent changes could not be listed"));
    };
    start();
    const timer = setInterval(send, EVERY_MS);
    window.addEventListener("online", send);
    window.addEventListener("flowplan:workspace-changed", send);
    window.addEventListener(UNSENT_EVENT, later);
    window.addEventListener("storage", other);
    return () => {
      open = false;
      clearTimeout(soon);
      clearInterval(timer);
      window.removeEventListener("online", send);
      window.removeEventListener("flowplan:workspace-changed", send);
      window.removeEventListener(UNSENT_EVENT, later);
      window.removeEventListener("storage", other);
    };
  }, [userId]);
  // Unlocked here: encrypted changes that waited for the key go now.
  useSubscription(() => {
    const notes = unlocked ? unsentStorage() : null;
    const waits = !!notes && unsentEntries(notes, userId).some((e) => e.reason === "key");
    const now = waits ? setTimeout(() => sendSoon(userId, true), 0) : undefined;
    return () => clearTimeout(now);
  }, [unlocked, userId]);
  return waiting;
}
