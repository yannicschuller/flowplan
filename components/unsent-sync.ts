"use client";
// What waits on this device while its page is closed (#1561): looks after a
// reload or restart, when the connection or the live channel comes back,
// after an unlock and every few seconds, and has it sent. The sender
// (components/unsent-send.ts) loads only then: nothing waits for most people
// most of the time.
import { useCallback, useEffect, useRef, useState } from "react";
import type { WaitingPage } from "@/lib/unsent";
import { isUnsentKey, unsentEntries, waitingPages } from "@/lib/unsent";
import { useE2ee } from "./e2ee-store";
import { noteEarlierStores, restoreNotes, setUnsentAccount, UNSENT_EVENT, unsentStorage } from "./unsent-store";

const EVERY_MS = 10_000;

// Without a connection the code may not load: the next look tries again.
export async function sendUnsentNow(userId: string, force = false) {
  if (!navigator.onLine) return;
  const sender = await import("./unsent-send").catch(() => null);
  await sender?.sendUnsentNow(userId, force);
}

// The text of a document that can not be sent, for the person to copy.
export const unsentText = async (name: string) => (await import("./unsent-send")).unsentText(name);

// In the open workspace: sends, and the pages that wait.
export function useUnsentSync(userId: string, titleOf: (pageId: string) => string | undefined, online: boolean) {
  const titles = useRef(titleOf);
  titles.current = titleOf;
  // While rendering: editors of this render keep their notes for this account.
  if (typeof window !== "undefined") setUnsentAccount(userId, (id) => titles.current(id));
  const [waiting, setWaiting] = useState<WaitingPage[]>([]);
  const unlocked = useE2ee().unlocked;
  const look = useCallback(() => {
    const notes = unsentStorage();
    const next = notes ? waitingPages(unsentEntries(notes, userId), Date.now(), online && navigator.onLine) : [];
    setWaiting((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
  }, [userId, online]);
  useEffect(() => {
    let soon: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      soon ??= setTimeout(() => {
        soon = undefined;
        look();
      }, 1000);
    };
    const other = (e: StorageEvent) => {
      if (e.key === null || isUnsentKey(e.key, userId)) later();
    };
    // Without anything waiting this reads localStorage and asks nothing.
    const send = () => {
      const notes = unsentStorage();
      if (notes && unsentEntries(notes, userId).length) void sendUnsentNow(userId);
      later();
    };
    void Promise.all([restoreNotes(userId), noteEarlierStores(userId)]).then(send);
    const timer = setInterval(send, EVERY_MS);
    window.addEventListener("online", send);
    window.addEventListener("flowplan:workspace-changed", send);
    window.addEventListener(UNSENT_EVENT, later);
    window.addEventListener("storage", other);
    look();
    return () => {
      clearTimeout(soon);
      clearInterval(timer);
      window.removeEventListener("online", send);
      window.removeEventListener("flowplan:workspace-changed", send);
      window.removeEventListener(UNSENT_EVENT, later);
      window.removeEventListener("storage", other);
    };
  }, [userId, look]);
  // Unlocked here: encrypted changes that waited for the key go now.
  useEffect(() => {
    if (!unlocked) return;
    const notes = unsentStorage();
    if (notes && unsentEntries(notes, userId).some((e) => e.reason === "key")) void sendUnsentNow(userId, true);
  }, [unlocked, userId]);
  return waiting;
}
